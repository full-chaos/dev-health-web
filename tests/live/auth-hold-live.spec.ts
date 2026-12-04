/**
 * CHAOS-14884: the routes that replace the session (switch-org, change-password, onboard) mark the OLD session; a
 * read that carries the old session writes nothing for 120 s. These cells pin the other side against the real
 * issuer: the NEW session (a new sid) is never held, so its refreshes inside the 120 s are written and the user
 * stays signed in.
 *
 * Venue: auth-service with AUTH_ACCESS_TOKEN_LIFETIME=5m (the shortest the issuer allows), so the new access token
 * is inside web's 5 minute refresh lead at once and every session read refreshes. The cells then assert the
 * mechanism: each read rewrites the session cookie (a plain read writes none since CHAOS-14882). Without that venue
 * they cannot refresh and are skipped by name, never passed.
 */
import { readFileSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";
import { getSuperuserToken, testEmail } from "./helpers";
import {
    MULTI_ORG_PASSWORD,
    addMember,
    createOrg,
    createUserWithoutOrg,
    pickOrg,
    sessionOrgId,
    signInWithOrg,
} from "./multi-org.helpers";

test.describe.configure({ mode: "serial", retries: 0 });
test.setTimeout(180_000);

const FORCED_REFRESH = process.env.LIVE_FORCED_REFRESH === "1";
const NO_VENUE =
    "Set LIVE_FORCED_REFRESH=1 with auth-service AUTH_ACCESS_TOKEN_LIFETIME=5m: every session read then refreshes";

/** The session cookie as the browser holds it (every chunk, in order). */
async function sessionCookie(page: Page): Promise<string> {
    const cookies = await page.context().cookies();
    return cookies
        .filter((c) => /^(?:__Secure-)?authjs\.session-token(?:\.\d+)?$/.test(c.name))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((c) => c.value)
        .join("");
}

/** Two session reads inside 120 s of the replacing call: each refreshes, is written, and the session stays. */
async function newSessionRefreshesAndStays(page: Page, wantOrg: string): Promise<void> {
    let before = await sessionCookie(page);
    expect(before, "a session cookie after the replacing call").not.toBe("");
    for (const read of [1, 2]) {
        expect(await sessionOrgId(page), `session org at read ${read}`).toBe(wantOrg);
        const after = await sessionCookie(page);
        expect(after, `read ${read} refreshed and its rotated pair was written`).not.toBe(before);
        before = after;
    }
    const res = await page.request.get("/api/auth/session");
    const body = (await res.json()) as { user?: { org_id?: string }; error?: string } | null;
    expect(body?.error, "no session error after the refreshes").toBeUndefined();
    expect(body?.user?.org_id, "still signed in on the new session").toBe(wantOrg);
}

// Tagged @forced-refresh: the --forced-refresh venue runs the auth-journeys tier with LIVE_GUIDED_ONBOARDING=1, whose
// grep keeps @guided and @forced-refresh tests (playwright.live.config.ts); every other pass keeps them too and they
// skip there BY NAME (never dropped silently). The switch-org and change-password cells add their own members, so they
// run on a backend that creates no org on register too.
test.describe("the new session is never held (CHAOS-14884) @forced-refresh", () => {
    test.skip(!FORCED_REFRESH, NO_VENUE);

    let superToken = "";
    test.beforeAll(async ({ request }) => {
        superToken = (await getSuperuserToken(request)) ?? "";
        expect(superToken, "the superuser could not sign in").not.toBe("");
    });

    test("switch-org: the new session refreshes twice inside 120 s and stays signed in", async ({
        browser,
        request,
        baseURL,
    }) => {
        const orgO = await createOrg(request, superToken, "Hold O");
        const orgB = await createOrg(request, superToken, "Hold B");
        const email = testEmail("hold-switch");
        const userId = await createUserWithoutOrg(request, superToken, email);
        await addMember(request, superToken, orgO, userId, "member", "adding the user to O");
        await addMember(request, superToken, orgB, userId, "member", "adding the user to B");
        const context = await browser.newContext({ baseURL });
        try {
            const page = await context.newPage();
            await signInWithOrg(page, email, orgO);
            await page.goto("/dashboard");
            await expect(page.locator("#org-switcher")).toBeEnabled({ timeout: 60_000 });
            expect(await pickOrg(page, orgB), "switch-org to B").toBe(200);
            await newSessionRefreshesAndStays(page, orgB);
        } finally {
            await context.close();
        }
    });

    test("change-password: the new session refreshes twice inside 120 s and stays signed in", async ({
        browser,
        request,
        baseURL,
    }) => {
        const org = await createOrg(request, superToken, "Hold P");
        const email = testEmail("hold-password");
        const userId = await createUserWithoutOrg(request, superToken, email);
        await addMember(request, superToken, org, userId, "member", "adding the user to the org");
        const context = await browser.newContext({ baseURL });
        try {
            const page = await context.newPage();
            await signInWithOrg(page, email, org);
            await page.goto("/settings");
            const newPassword = `${MULTI_ORG_PASSWORD}Z9`;
            await page.locator("#current_password").fill(MULTI_ORG_PASSWORD);
            await page.locator("#new_password").fill(newPassword);
            await page.locator("#confirm_password").fill(newPassword);
            const update = page.waitForResponse(
                (r) =>
                    new URL(r.url()).pathname === "/api/auth/session" &&
                    r.request().method() === "POST",
            );
            await page.getByRole("button", { name: "Change password" }).click();
            expect((await update).status(), "the session update after the change").toBe(200);
            await expect(page.getByText("Password changed.", { exact: false })).toBeVisible();
            await newSessionRefreshesAndStays(page, org);
        } finally {
            await context.close();
        }
    });

    test("onboard: the new session refreshes twice inside 120 s and stays signed in", async ({
        browser,
        request,
        baseURL,
    }) => {
        test.skip(
            process.env.LIVE_GUIDED_ONBOARDING !== "1",
            "Set LIVE_GUIDED_ONBOARDING=1 (backend AUTH_AUTO_CREATE_ORG_ON_REGISTER=false) for the orgless onboarding step",
        );
        const email = testEmail("hold-onboard");
        await createUserWithoutOrg(request, superToken, email);
        const context = await browser.newContext({ baseURL });
        try {
            const page = await context.newPage();
            await page.goto("/auth/signin");
            await page.getByLabel("Email", { exact: true }).fill(email);
            await page.getByLabel("Password", { exact: true }).fill(MULTI_ORG_PASSWORD);
            await page.getByRole("button", { name: /^sign in$/i }).click();
            await expect(page).toHaveURL(/\/auth\/onboard\/workspace/, { timeout: 60_000 });
            await expect(page.getByRole("button", { name: "Create Workspace" })).toBeEnabled({
                timeout: 30_000,
            });
            await page
                .getByLabel("Organization Name")
                .fill(`Hold Onboard ${Date.now().toString(36)}`);
            await page.getByRole("button", { name: "Create Workspace" }).click();
            await expect(page).toHaveURL(/\/auth\/onboard\/integration/, { timeout: 60_000 });
            const org = await sessionOrgId(page);
            expect(org, "the session names the new workspace").not.toBe("");
            await newSessionRefreshesAndStays(page, org);
        } finally {
            await context.close();
        }
    });
});

// A measurement that did not happen must fail: if web cannot reach Valkey in this pass, the hold is off (fail-open)
// and every cell above would pass for the wrong reason. The web server log of the pass must hold no
// "session supersede record unavailable" line after a switch that marks the replaced session.
test.describe("web reaches Valkey in the auth-journeys pass (CHAOS-14884)", () => {
    test.skip(
        !process.env.LIVE_WEB_LOG,
        "Set LIVE_WEB_LOG (the web server log of this pass); a venue without it checks Valkey another way",
    );

    test("a switch marks the replaced session without a Valkey warning", async ({
        browser,
        request,
        baseURL,
    }) => {
        const superToken = (await getSuperuserToken(request)) ?? "";
        expect(superToken, "the superuser could not sign in").not.toBe("");
        const orgO = await createOrg(request, superToken, "Valkey O");
        const orgB = await createOrg(request, superToken, "Valkey B");
        const email = testEmail("hold-valkey");
        const userId = await createUserWithoutOrg(request, superToken, email);
        await addMember(request, superToken, orgO, userId, "member", "adding the user to O");
        await addMember(request, superToken, orgB, userId, "member", "adding the user to B");
        const context = await browser.newContext({ baseURL });
        try {
            const page = await context.newPage();
            await signInWithOrg(page, email, orgO);
            await page.goto("/dashboard");
            await expect(page.locator("#org-switcher")).toBeEnabled({ timeout: 60_000 });
            expect(await pickOrg(page, orgB), "switch-org to B").toBe(200);
        } finally {
            await context.close();
        }
        // The mark is written before the switch answers; give the piped log a moment to flush.
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        const log = readFileSync(process.env.LIVE_WEB_LOG!, "utf8");
        expect(log.length, "the web server log of this pass is not empty").toBeGreaterThan(0);
        expect(
            log.split("session supersede record unavailable").length - 1,
            "web logged no Valkey warning for the supersede mark (REDIS_URL set and reachable)",
        ).toBe(0);
    });
});
