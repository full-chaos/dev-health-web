import { expect, test } from "@playwright/test";
import {
    authHeaders,
    envFault,
    expectRegisterAccepted,
    getSuperuserToken,
    liveBackendUrl,
    loginUser,
    registerUser,
    testEmail,
    userIdByEmail,
    verifyUserViaStack,
} from "./helpers";
import { isOffboardRefusal, OFFBOARD_REFUSALS, replacementTokenFault } from "./answerChecks";

/**
 * Live e2e for organization deletion / offboarding (CHAOS-2020).
 *
 * Verifies, against a real dev-health-ops backend, that:
 *  - dry-run returns a deletion plan WITHOUT deleting,
 *  - a real delete removes the organization,
 *  - the offboarded user's access to the org is invalidated afterwards.
 *
 * Runs in the live-e2e suite (real backend required); skips cleanly otherwise.
 */
test.describe("organization deletion / offboarding @guided", () => {
    test.describe.configure({ mode: "serial" });

    const email = testEmail("offboard");
    const password = "TestPass123!";
    let userToken = "";
    let memberToken = "";
    let deleted = false;
    let superToken = "";
    let orgId = "";

    test.beforeAll(async ({ request }) => {
        const regRes = await request.post(`${liveBackendUrl}/api/v1/auth/register`, {
            maxRedirects: 0,
            data: { email, password, full_name: "Offboard User" },
            headers: { Origin: liveBackendUrl },
        });
        expectRegisterAccepted(regRes);

        superToken = (await getSuperuserToken(request)) ?? "";
        const userId = superToken ? await userIdByEmail(request, email, superToken) : "";
        if (superToken && userId) verifyUserViaStack(email);

        const login = (await loginUser(request, email, password)) as {
            access_token?: string;
        };
        userToken = login.access_token ?? "";

        if (userToken) {
            const onboard = await request.post(`${liveBackendUrl}/api/v1/auth/onboard`, {
                maxRedirects: 0,
                headers: authHeaders(userToken),
                data: { action: "create_org", org_name: "Offboard Corp" },
            });
            if (onboard.ok()) {
                const data = (await onboard.json()) as Record<string, unknown>;
                orgId = ((data.org_id ?? data.organization_id) as string) ?? "";
                // Onboarding ends the login session: the member's org calls use the answer's token.
                memberToken = typeof data.access_token === "string" ? data.access_token : "";
            }
        }
    });

    test("dry-run returns a deletion plan without deleting", async ({ request }) => {
        if (!superToken || !orgId) {
            envFault("Backend unavailable or org not provisioned");
            return;
        }

        const res = await request.delete(
            `${liveBackendUrl}/api/v1/admin/orgs/${orgId}?dry_run=true`,
            { maxRedirects: 0, headers: authHeaders(superToken) },
        );
        expect(res.status()).toBe(200);

        const plan = (await res.json()) as {
            organization_id: string;
            dry_run: boolean;
            postgres: { total: number; tables: Record<string, number> };
            disabled_jobs: number;
        };
        expect(plan.organization_id).toBe(orgId);
        expect(plan.dry_run).toBe(true);
        expect(plan.postgres.tables.organizations).toBe(1);

        // Dry-run must NOT delete: a second dry-run still sees the organization.
        const again = await request.delete(
            `${liveBackendUrl}/api/v1/admin/orgs/${orgId}?dry_run=true`,
            { maxRedirects: 0, headers: authHeaders(superToken) },
        );
        const againPlan = (await again.json()) as {
            postgres: { tables: Record<string, number> };
        };
        expect(againPlan.postgres.tables.organizations).toBe(1);
    });

    test("real delete removes the organization", async ({ request }) => {
        if (!superToken || !orgId) {
            envFault("Backend unavailable or org not provisioned");
            return;
        }

        // Before the delete the member token reads the org, so the later refusal is the delete's.
        expect(
            replacementTokenFault(memberToken, userToken),
            "the member token (the onboard answer's, not the login's)",
        ).toBe("");
        const before = await request.get(`${liveBackendUrl}/api/v1/orgs/me`, {
            maxRedirects: 0,
            headers: { ...authHeaders(memberToken), "X-Org-Id": orgId },
        });
        expect(before.status(), "GET /orgs/me with the member token before the delete").toBe(200);

        const res = await request.delete(`${liveBackendUrl}/api/v1/admin/orgs/${orgId}`, {
            maxRedirects: 0,
            headers: authHeaders(superToken),
        });
        expect(res.status()).toBe(200);
        const result = (await res.json()) as { dry_run: boolean };
        expect(result.dry_run).toBe(false);
        deleted = true;

        // The organization is gone from active systems.
        const after = await request.delete(
            `${liveBackendUrl}/api/v1/admin/orgs/${orgId}?dry_run=true`,
            { maxRedirects: 0, headers: authHeaders(superToken) },
        );
        const afterPlan = (await after.json()) as {
            postgres: { tables: Record<string, number> };
        };
        expect(afterPlan.postgres.tables.organizations).toBe(0);
    });

    test("offboarded user's org access is invalidated", async ({ request }) => {
        if (!memberToken || !orgId) {
            envFault("Backend unavailable or org not provisioned");
            return;
        }

        expect(deleted, "the real-delete cell completed the delete").toBe(true);

        // The user's membership was removed; org-scoped access must no longer resolve.
        const me = await request.get(`${liveBackendUrl}/api/v1/orgs/me`, {
            maxRedirects: 0,
            headers: { ...authHeaders(memberToken), "X-Org-Id": orgId },
        });
        expect(
            isOffboardRefusal(me.status()),
            `GET /orgs/me after the delete answered ${me.status()}, want one of ${OFFBOARD_REFUSALS.join(", ")}`,
        ).toBe(true);

        // Re-login: the user no longer belongs to any org → needs onboarding again.
        const relogin = (await loginUser(request, email, password)) as {
            needs_onboarding?: boolean;
        };
        expect(relogin.needs_onboarding).toBe(true);
    });
});
