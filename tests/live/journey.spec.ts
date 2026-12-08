/**
 * Live API journey tests — CHAOS-709
 *
 * Each describe group creates its own user via POST /register (self-bootstrapping;
 * no SQL seeding). The orgless first-run assertions (a fresh user has
 * needs_onboarding=true and only becomes onboarded after an explicit POST
 * /onboard) only hold when the backend runs with
 * AUTH_AUTO_CREATE_ORG_ON_REGISTER=false; the default live-e2e backend keeps
 * auto-org ON, so those checks are gated behind LIVE_GUIDED_ONBOARDING=1. The
 * credentials/sync journeys are flag-agnostic (POST /onboard is best-effort).
 * The seeded superuser admin (see helpers.ts) verifies emails and stays distinct
 * from these per-test users. Run with playwright.live.config.ts.
 */
import { expect, test } from "@playwright/test";
import {
    authHeaders,
    envFault,
    expectRegisterAccepted,
    getSuperuserToken,
    liveBackendUrl,
    loginUser,
    setupFault,
    setupUser,
    testEmail,
    userIdByEmail,
    verifyUserViaStack,
    type SetupUser,
} from "./helpers";
import { replacementTokenFault } from "./answerChecks";

declare const process: { env: Record<string, string | undefined> };

// The orgless first-run assertions below only hold when the live backend runs
// with AUTH_AUTO_CREATE_ORG_ON_REGISTER=false. The default live-e2e backend keeps
// auto-org ON (production-preserving default), so a fresh signup already has an
// org and needs_onboarding=false. Gate those assertions behind an opt-in env so
// the default suite is green; the guided flow is covered flag-on by
// playwright.onboarding.config.ts (tests/auth-onboard.spec.ts).
const liveGuidedOnboarding =
    process.env.LIVE_GUIDED_ONBOARDING === "true" || process.env.LIVE_GUIDED_ONBOARDING === "1";

/**
 * Every credential id this identity can currently see, asserted retrievable.
 *
 * Shared by the create-time existence proof and the listing test so the two
 * cannot drift apart -- they are answering the same question ("is this row
 * really there?") and a second copy of the response-shape handling would be a
 * place for them to start disagreeing.
 */
async function listCredentialIds(
    request: import("@playwright/test").APIRequestContext,
    token: string,
): Promise<readonly string[]> {
    const res = await request.get(`${liveBackendUrl}/api/v1/admin/credentials`, {
        maxRedirects: 0,
        headers: authHeaders(token),
    });
    expect(res.status(), "listing credentials failed, so existence cannot be established").toBe(
        200,
    );
    const data = await res.json();
    const list = Array.isArray(data) ? data : ((data as { items?: unknown[] }).items ?? []);
    return (list as Array<Record<string, unknown>>)
        .map((entry) => (entry.id ?? entry.credential_id ?? "") as string)
        .filter((id) => id.length > 0);
}

// ──────────────────────────────────────────────────────────────────────────────
// Registration & Login (2 tests — independent, no serial needed)
// ──────────────────────────────────────────────────────────────────────────────

test("POST /register \u2192 accepted (202)", async ({ request }) => {
    const email = testEmail("reg");
    const res = await request.post(`${liveBackendUrl}/api/v1/auth/register`, {
        maxRedirects: 0,
        data: { email, password: "TestPass123!", full_name: "Reg User" },
        headers: { Origin: liveBackendUrl },
    });
    expectRegisterAccepted(res);

    // The answer is one message with no ids, and a taken address gets the same status and body.
    const firstText = await res.text();
    const data = JSON.parse(firstText) as Record<string, unknown>;
    expect(typeof data.message).toBe("string");
    expect(data.user_id).toBeUndefined();
    expect(data.org_id).toBeUndefined();

    const again = await request.post(`${liveBackendUrl}/api/v1/auth/register`, {
        maxRedirects: 0,
        data: { email, password: "TestPass123!", full_name: "Reg User" },
        headers: { Origin: liveBackendUrl },
    });
    expectRegisterAccepted(again);
    expect(await again.text()).toBe(firstText);
});

test("POST /login after fresh registration \u2192 needs_onboarding true @guided", async ({
    request,
}) => {
    test.skip(
        !liveGuidedOnboarding,
        "Set LIVE_GUIDED_ONBOARDING=1 (backend AUTH_AUTO_CREATE_ORG_ON_REGISTER=false) for the orgless needs_onboarding assertion",
    );
    const email = testEmail("login");
    const regRes = await request.post(`${liveBackendUrl}/api/v1/auth/register`, {
        maxRedirects: 0,
        data: { email, password: "TestPass123!", full_name: "Login User" },
        headers: { Origin: liveBackendUrl },
    });
    expectRegisterAccepted(regRes);

    // Verify the user's email via superuser so login returns tokens
    const suToken = await getSuperuserToken(request);
    const userId = suToken ? await userIdByEmail(request, email, suToken) : "";
    if (!suToken || !userId) {
        envFault("Cannot verify user \u2014 superuser unavailable");
        return;
    }
    verifyUserViaStack(email);

    const data = (await loginUser(request, email, "TestPass123!")) as {
        access_token?: string;
        needs_onboarding?: boolean;
    };
    expect(typeof data.access_token).toBe("string");
    expect(data.needs_onboarding).toBe(true);
});

// ──────────────────────────────────────────────────────────────────────────────
// Onboarding Journey (serial — tests depend on each other)
// ──────────────────────────────────────────────────────────────────────────────

test.describe("onboarding journey @guided", () => {
    test.describe.configure({ mode: "serial" });
    test.skip(
        !liveGuidedOnboarding,
        "Set LIVE_GUIDED_ONBOARDING=1 (backend AUTH_AUTO_CREATE_ORG_ON_REGISTER=false) for the create_org-from-orgless journey",
    );

    const email = testEmail("onboard");
    const password = "TestPass123!";
    let token = "";
    let onboardToken = "";
    let reloginToken = "";
    let setup: SetupUser = { token: "", steps: [] };

    test.beforeAll(async ({ request }) => {
        // CHAOS-12865: every setup step is recorded, so a missing token names the step that failed.
        setup = await setupUser(request, { email, password, fullName: "Onboard User" });
        token = setup.token;
    });

    test("POST /onboard with org_name → success, returns org_id", async ({ request }) => {
        if (!token) {
            envFault(setupFault(setup));
            return;
        }

        const res = await request.post(`${liveBackendUrl}/api/v1/auth/onboard`, {
            maxRedirects: 0,
            headers: authHeaders(token),
            data: { action: "create_org", org_name: "Journey Corp" },
        });
        expect(res.status()).toBe(200);

        const data = (await res.json()) as Record<string, unknown>;
        expect(typeof data.org_id === "string" || typeof data.organization_id === "string").toBe(
            true,
        );
        expect(typeof data.access_token, "the onboard answer carries the new access token").toBe(
            "string",
        );
        onboardToken = data.access_token as string;
        expect(replacementTokenFault(onboardToken, token), "the onboard answer token").toBe("");
    });

    // Onboarding ends the caller's session: the old token is refused, the answer's token works.
    test("old token after onboarding → 401, onboard answer token → 200", async ({ request }) => {
        if (!token) {
            envFault(setupFault(setup));
            return;
        }

        expect(onboardToken, "the onboard cell supplied the new token").not.toBe("");
        const old = await request.get(`${liveBackendUrl}/api/v1/auth/me`, {
            maxRedirects: 0,
            headers: authHeaders(token),
        });
        expect(old.status(), "GET /me with the pre-onboarding token").toBe(401);
        const fresh = await request.get(`${liveBackendUrl}/api/v1/auth/me`, {
            maxRedirects: 0,
            headers: authHeaders(onboardToken),
        });
        expect(fresh.status(), "GET /me with the onboard answer token").toBe(200);
    });

    test("re-login after onboarding → needs_onboarding false", async ({ request }) => {
        if (!token) {
            envFault(setupFault(setup));
            return;
        }

        const data = (await loginUser(request, email, password)) as {
            needs_onboarding?: boolean;
            access_token?: unknown;
        };
        expect(data.needs_onboarding).toBe(false);
        expect(typeof data.access_token, "the re-login answer carries an access token").toBe(
            "string",
        );
        reloginToken = data.access_token as string;
        expect(replacementTokenFault(reloginToken, token), "the re-login token").toBe("");
    });

    test("second POST /onboard → 400 (already onboarded)", async ({ request }) => {
        if (!token) {
            envFault(setupFault(setup));
            return;
        }

        expect(reloginToken, "the re-login cell supplied its token").not.toBe("");
        const res = await request.post(`${liveBackendUrl}/api/v1/auth/onboard`, {
            maxRedirects: 0,
            headers: authHeaders(reloginToken),
            data: { action: "create_org", org_name: "Duplicate Corp" },
        });
        expect(res.status()).toBe(400);
    });
});

// ──────────────────────────────────────────────────────────────────────────────
// Credentials Journey (serial)
// ──────────────────────────────────────────────────────────────────────────────

test.describe("credentials journey", () => {
    test.describe.configure({ mode: "serial" });

    const email = testEmail("creds");
    const password = "TestPass123!";
    let token = "";
    let setup: SetupUser = { token: "", steps: [] };
    let credentialId = "";

    test.beforeAll(async ({ request }) => {
        // CHAOS-12865: every setup step is recorded, so a missing token names the step that failed.
        setup = await setupUser(request, {
            email,
            password,
            fullName: "Creds User",
            orgName: "Creds Org",
        });
        token = setup.token;
    });

    test("POST /credentials → created credential", async ({ request }) => {
        if (!token) {
            envFault(setupFault(setup));
            return;
        }

        const res = await request.post(`${liveBackendUrl}/api/v1/admin/credentials`, {
            maxRedirects: 0,
            headers: authHeaders(token),
            data: {
                provider: "github",
                credentials: { token: "fake-token-for-testing" },
                config: { org: "test-org" },
            },
        });
        expect([200, 201]).toContain(res.status());

        const data = (await res.json()) as Record<string, unknown>;
        credentialId = (data.id ?? data.credential_id ?? "") as string;
        expect(credentialId).toBeTruthy();

        // Prove the credential EXISTS server-side here, rather than inferring it
        // from "the create call handed us an id".
        //
        // This is load-bearing for the next test. `POST /credentials/test`
        // answers 404 "Credential not found" for THREE different states: the row
        // is absent, the row carries no encrypted payload, or decrypting it
        // failed. Without an independent existence check, a 404 there cannot be
        // told apart from any of them, and the failure reads as a mystery. With
        // the row confirmed present in this org's own listing first, that 404
        // narrows to "exists but the server cannot read it".
        const ids = await listCredentialIds(request, token);
        expect(
            ids,
            "the credential the create call reported was not retrievable immediately " +
                "afterwards -- it was never persisted, or it is not visible to the " +
                "identity that created it",
        ).toContain(credentialId);
    });

    test("POST /credentials/test → success false (fake token expected)", async ({ request }) => {
        if (!token || !credentialId) {
            envFault(setupFault(setup) || "No credential: the create case gave none");
            return;
        }

        const res = await request.post(`${liveBackendUrl}/api/v1/admin/credentials/test`, {
            maxRedirects: 0,
            headers: authHeaders(token),
            data: { provider: "github", credential_id: credentialId },
        });
        // The endpoint returns 200 with success:false when credential validation runs and fails.
        // Some backend versions return 422 before validation for malformed invalid credentials.
        //
        // Deliberately NOT widened to accept 404. The previous test proved this
        // credential is retrievable, so a 404 here cannot mean "no such
        // credential" -- it means the server found the row and could not use it
        // (empty encrypted payload, or a decrypt/parse failure, both of which ops
        // currently reports with the same status). Accepting 404 would also
        // silence the genuinely-missing case, which is most of what this
        // assertion exists to catch.
        expect(
            [200, 422],
            "credentials/test answered 404 for a credential proven retrievable by the " +
                "previous test: the row exists but the server could not read it. Check the " +
                'ops API log for "Failed to decrypt/parse integration config" -- that line ' +
                "distinguishes a decrypt failure from an empty payload. Do not widen this " +
                "assertion to accept 404.",
        ).toContain(res.status());

        if (res.status() === 200) {
            const data = (await res.json()) as { success?: boolean };
            expect(data.success).toBe(false);
        }
    });

    test("GET /credentials → array includes the created credential", async ({ request }) => {
        if (!token || !credentialId) {
            envFault(setupFault(setup) || "No credential: the create case gave none");
            return;
        }

        expect(await listCredentialIds(request, token)).toContain(credentialId);
    });

    // Best-effort cleanup
    test.afterAll(async ({ request }) => {
        if (!token || !credentialId) return;
        try {
            await request.delete(`${liveBackendUrl}/api/v1/admin/credentials/github/default`, {
                headers: authHeaders(token),
            });
        } catch {
            // Ignore cleanup errors; this is best-effort only.
        }
    });
});

// ──────────────────────────────────────────────────────────────────────────────
// Sync Journey (serial)
// ──────────────────────────────────────────────────────────────────────────────

test.describe("sync journey", () => {
    test.describe.configure({ mode: "serial" });

    const email = testEmail("sync");
    const password = "TestPass123!";
    let token = "";
    let setup: SetupUser = { token: "", steps: [] };
    let syncConfigId = "";

    test.beforeAll(async ({ request }) => {
        // CHAOS-12865: every setup step is recorded, so a missing token names the step that failed.
        setup = await setupUser(request, {
            email,
            password,
            fullName: "Sync User",
            orgName: "Sync Org",
        });
        token = setup.token;
    });

    test("POST /sync-configs → created; POST trigger → 202", async ({ request }) => {
        if (!token) {
            envFault(setupFault(setup));
            return;
        }

        // Create a credential first for the sync config
        const credRes = await request.post(`${liveBackendUrl}/api/v1/admin/credentials`, {
            maxRedirects: 0,
            headers: authHeaders(token),
            data: {
                provider: "github",
                credentials: { token: "fake-sync-token" },
                config: { org: "sync-test-org" },
            },
        });
        expect([200, 201]).toContain(credRes.status());
        const credData = (await credRes.json()) as Record<string, unknown>;
        const credId = (credData.id ?? credData.credential_id ?? "") as string;

        const createRes = await request.post(`${liveBackendUrl}/api/v1/admin/sync-configs`, {
            maxRedirects: 0,
            headers: authHeaders(token),
            data: {
                name: "Journey Sync Config",
                provider: "github",
                credential_id: credId || undefined,
                sync_options: { all_repos: true },
            },
        });
        expect([200, 201]).toContain(createRes.status());

        const createData = (await createRes.json()) as Record<string, unknown>;
        syncConfigId = (createData.id ?? createData.sync_config_id ?? "") as string;
        expect(syncConfigId).toBeTruthy();

        // Trigger sync
        const triggerRes = await request.post(
            `${liveBackendUrl}/api/v1/admin/sync-configs/${syncConfigId}/trigger`,
            { maxRedirects: 0, headers: authHeaders(token) },
        );
        expect(triggerRes.status()).toBe(202);
    });

    test("GET /sync-configs/:id/jobs → returns array", async ({ request }) => {
        if (!token || !syncConfigId) {
            envFault(setupFault(setup) || "No sync config: the create case gave none");
            return;
        }

        const res = await request.get(
            `${liveBackendUrl}/api/v1/admin/sync-configs/${syncConfigId}/jobs`,
            { maxRedirects: 0, headers: authHeaders(token) },
        );
        expect(res.status()).toBe(200);

        const data = await res.json();
        const list = Array.isArray(data) ? data : ((data as { items?: unknown[] }).items ?? []);
        expect(Array.isArray(list)).toBe(true);
    });

    // Best-effort cleanup
    test.afterAll(async ({ request }) => {
        if (!token || !syncConfigId) return;
        try {
            await request.delete(`${liveBackendUrl}/api/v1/admin/sync-configs/${syncConfigId}`, {
                headers: authHeaders(token),
            });
        } catch {
            // Ignore cleanup errors; this is best-effort only.
        }
    });
});
