/**
 * CHAOS-13290: setup helpers for the live specs that need one user in two organizations.
 * Users are owned by auth-service: POST /api/v1/admin/users answers 409 operation_moved, so a user registers through the
 * public route and is verified through the stack verb; rows are written through the superuser admin API.
 */
import { expect, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";
import {
    adminUserLookup,
    authHeaders,
    dropAutoOrg,
    expectRegisterAccepted,
    liveBackendUrl,
    verifyUserViaStack,
} from "./helpers";

export const MULTI_ORG_PASSWORD = "TestPass123!TestPass123!";

export async function expectAnswer(
    res: APIResponse,
    statuses: readonly number[],
    step: string,
): Promise<void> {
    if (statuses.includes(res.status())) return;
    const body = (await res.text()).slice(0, 500);
    expect(res.status(), `${step} answered ${res.status()}: ${body}`).toBe(statuses[0]);
}

/** An organization with no member rows, created by the superuser. */
export async function createOrg(
    request: APIRequestContext,
    superToken: string,
    label: string,
): Promise<string> {
    const res = await request.post(`${liveBackendUrl}/api/v1/admin/orgs`, {
        headers: authHeaders(superToken),
        data: { name: `${label} ${Date.now()}` },
    });
    await expectAnswer(res, [201, 200], `creating organization ${label}`);
    const id = ((await res.json()) as { id?: string }).id ?? "";
    expect(id, `organization ${label} has no id`).not.toBe("");
    return id;
}

/**
 * A verified user with no membership: register auto-creates an owned org, which is dropped. Returns the user id. With
 * `{ anyBackend: true }` a backend that creates no org on register is accepted too (nothing to drop); any other
 * membership count still fails.
 */
export async function createUserWithoutOrg(
    request: APIRequestContext,
    superToken: string,
    email: string,
    { anyBackend = false }: { anyBackend?: boolean } = {},
): Promise<string> {
    expectRegisterAccepted(
        await request.post(`${liveBackendUrl}/api/v1/auth/register`, {
            data: { email, password: MULTI_ORG_PASSWORD, full_name: "Multi Org User" },
            headers: { Origin: liveBackendUrl },
        }),
    );
    expect(verifyUserViaStack(email), "verifying the multi-org user").toBe(true);
    await dropAutoOrg(request, email, superToken, { allowNone: anyBackend });
    const lookup = await adminUserLookup(request, email, superToken);
    expect(lookup.status, `the admin user list answered ${lookup.status}`).toBe(200);
    const userId = lookup.id;
    expect(userId, "the multi-org user is not in the admin user list").not.toBe("");
    return userId;
}

export async function addMember(
    request: APIRequestContext,
    superToken: string,
    orgId: string,
    userId: string,
    role: "admin" | "member",
    step: string,
): Promise<void> {
    await expectAnswer(
        await request.post(`${liveBackendUrl}/api/v1/admin/orgs/${orgId}/members`, {
            headers: authHeaders(superToken),
            data: { user_id: userId, role },
        }),
        [200, 201],
        step,
    );
}

export async function removeMember(
    request: APIRequestContext,
    superToken: string,
    orgId: string,
    userId: string,
    step: string,
): Promise<void> {
    await expectAnswer(
        await request.delete(`${liveBackendUrl}/api/v1/admin/orgs/${orgId}/members/${userId}`, {
            headers: authHeaders(superToken),
        }),
        [200],
        step,
    );
}

/** The organization id of the browser session, read from /api/auth/session ("" when there is none). */
export async function sessionOrgId(page: Page): Promise<string> {
    const res = await page.request.get("/api/auth/session");
    await expectAnswer(res, [200], "reading the session");
    const body = (await res.json()) as { user?: { org_id?: string } } | null;
    return body?.user?.org_id ?? "";
}

/** The login form sends no org_id: the user signs in with the named organization through the credentials callback itself. */
export async function signInWithOrg(page: Page, email: string, orgId: string): Promise<void> {
    const csrf = await page.request.get("/api/auth/csrf");
    await expectAnswer(csrf, [200], "reading the CSRF token");
    const { csrfToken } = (await csrf.json()) as { csrfToken: string };
    await expectAnswer(
        await page.request.post("/api/auth/callback/credentials", {
            form: {
                csrfToken,
                email,
                password: MULTI_ORG_PASSWORD,
                org_id: orgId,
                callbackUrl: "/dashboard",
            },
            maxRedirects: 0,
        }),
        [302, 303, 200],
        "the sign-in with the organization",
    );
    expect(await sessionOrgId(page), "the session organization after the sign-in").toBe(orgId);
}

const SWITCH_ROUTE = "/api/auth/switch-org";
const UPDATE_WAIT_MS = 15_000;

/**
 * Picks an organization in the shell's select and returns the status of the switch request it sends. The switch 200 is
 * not the session write: on a 200 this also waits for the page's update() (POST /api/auth/session) that writes it and
 * for the switch to end (CHAOS-14882), so a session read after this returns starts with the new cookie.
 */
export async function pickOrg(page: Page, orgId: string): Promise<number> {
    const answer = page.waitForResponse(
        (response) =>
            new URL(response.url()).pathname === SWITCH_ROUTE &&
            response.request().method() === "POST",
    );
    // CHAOS-14898: bounded. A page whose update() is a no-op (next-auth while its provider loads) sends no
    // update at all; that must fail loud in 15 s, never hang the test to its timeout.
    const update = page.waitForResponse(
        (response) =>
            new URL(response.url()).pathname === "/api/auth/session" &&
            response.request().method() === "POST",
        { timeout: UPDATE_WAIT_MS },
    );
    // A refused switch sends no update: this wait then rejects at the bound, unread, and must not fail the test.
    update.catch(() => undefined);
    await page.locator("#org-switcher").selectOption(orgId);
    const status = (await answer).status();
    if (status === 200) {
        let sent: Awaited<typeof update> | null = null;
        try {
            sent = await update;
        } catch (error) {
            // Loud: the timeout won, the page never sent its update.
            console.error(
                `pickOrg: the page sent no session update (POST /api/auth/session) within ${UPDATE_WAIT_MS} ms after a 200 switch: ${String(error)}`,
            );
        }
        expect(
            sent,
            `the page sent the session update within ${UPDATE_WAIT_MS} ms after the switch`,
        ).not.toBeNull();
        expect(sent!.status(), "the session update after the switch").toBe(200);
        // The select is disabled until the switch has confirmed the session (and applied the handoff again if a
        // read wrote the old organization back).
        await expect(page.locator("#org-switcher")).toBeEnabled();
    }
    return status;
}
