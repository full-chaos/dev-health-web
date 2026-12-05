/**
 * CHAOS-14884: the routes that replace the session (switch-org, change-password, onboard) mark the OLD session; a
 * read that carries the old session writes nothing for 120 s. These cells pin the other side against the real
 * issuer: the NEW session (a new sid) is never held, so its refresh inside the 120 s is written and the user
 * stays signed in.
 *
 * Venue: auth-service with AUTH_ACCESS_TOKEN_LIFETIME=6m: web's refresh lead is 5 minutes, so a pair becomes
 * refresh-eligible 60 s after it was issued, and only once per pair (a lifetime equal to the lead would make every
 * new pair refresh at once and chain rotations into refresh reuse, CHAOS-14908). The cells wait 61 s after the
 * replacing call, still inside the 120 s mark, and assert the mechanism: that read rewrites the session cookie (a
 * plain read writes none since CHAOS-14882) and the next read at once does not. Without that venue they cannot
 * refresh and are skipped by name, never passed.
 */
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
// The live skip gate (ci/live-e2e-skip-gate.mjs) lists a skipped case as NOT RUN only when its own title carries
// "[behind a flag]" and its skip reason starts with "NOT RUN"; any other skip fails the pass.
const NO_VENUE =
    "NOT RUN: set LIVE_FORCED_REFRESH=1 with auth-service AUTH_ACCESS_TOKEN_LIFETIME=6m: a pair then refreshes 60 s after it was issued";
// A pair is refresh-eligible this long after it was issued (lifetime 6 min - web's 5 min lead), plus 1 s.
const ELIGIBLE_AFTER_MS = 61_000;

/** The session cookie as the browser holds it (every chunk, in order). */
async function sessionCookie(page: Page): Promise<string> {
    const cookies = await page.context().cookies();
    return cookies
        .filter((c) => /^(?:__Secure-)?authjs\.session-token(?:\.\d+)?$/.test(c.name))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((c) => c.value)
        .join("");
}

/**
 * The new session, inside 120 s of the replacing call at `replacedAt`: once its pair is refresh-eligible, read 1
 * refreshes and its rotated pair is written; read 2 at once does not refresh (one refresh per pair, no chain); the
 * session stays.
 */
async function newSessionRefreshesOnceAndStays(
    page: Page,
    wantOrg: string,
    replacedAt: number,
): Promise<void> {
    const before = await sessionCookie(page);
    expect(before, "a session cookie after the replacing call").not.toBe("");
    const wait = replacedAt + ELIGIBLE_AFTER_MS - Date.now();
    if (wait > 0) await page.waitForTimeout(wait);
    expect(await sessionOrgId(page), "session org at read 1").toBe(wantOrg);
    expect(Date.now() - replacedAt, "read 1 is still inside the 120 s mark").toBeLessThan(110_000);
    const afterRead1 = await sessionCookie(page);
    expect(afterRead1, "read 1 refreshed and its rotated pair was written").not.toBe(before);
    expect(await sessionOrgId(page), "session org at read 2").toBe(wantOrg);
    expect(await sessionCookie(page), "read 2 did not refresh (a fresh pair, no chain)").toBe(
        afterRead1,
    );
    const res = await page.request.get("/api/auth/session");
    const body = (await res.json()) as { user?: { org_id?: string }; error?: string } | null;
    expect(body?.error, "no session error after the refresh").toBeUndefined();
    expect(body?.user?.org_id, "still signed in on the new session").toBe(wantOrg);
}

// Tagged @forced-refresh: the --forced-refresh venue runs the auth-journeys tier with LIVE_GUIDED_ONBOARDING=1, whose
// grep keeps @guided and @forced-refresh tests (playwright.live.config.ts); every other pass keeps them too and they
// skip there BY NAME (never dropped silently). Every cell registers a user with no membership on either backend
// (createUserWithoutOrg anyBackend: an auto-created org is dropped, none is accepted); the switch-org and
// change-password cells then create their own orgs and add the user as a member.
test.describe("the new session is never held (CHAOS-14884) @forced-refresh", () => {
    test.skip(!FORCED_REFRESH, NO_VENUE);

    let superToken = "";
    // The switch-org cell keeps the cookie it held BEFORE the switch (the replaced session O) for the positive cell.
    let replacedCookie = "";
    let replacedOrg = "";
    let switchedAt = 0;
    // The replaced pair was issued at sign-in, at or before this time.
    let replacedIssuedBy = 0;
    test.beforeAll(async ({ request }) => {
        superToken = (await getSuperuserToken(request)) ?? "";
        expect(superToken, "the superuser could not sign in").not.toBe("");
    });

    test("switch-org: the new session refreshes once inside 120 s and stays signed in [behind a flag]", async ({
        browser,
        request,
        baseURL,
    }) => {
        const orgO = await createOrg(request, superToken, "Hold O");
        const orgB = await createOrg(request, superToken, "Hold B");
        const email = testEmail("hold-switch");
        const userId = await createUserWithoutOrg(request, superToken, email, { anyBackend: true });
        await addMember(request, superToken, orgO, userId, "member", "adding the user to O");
        await addMember(request, superToken, orgB, userId, "member", "adding the user to B");
        const context = await browser.newContext({ baseURL });
        try {
            const page = await context.newPage();
            await signInWithOrg(page, email, orgO);
            replacedIssuedBy = Date.now();
            await page.goto("/dashboard");
            await expect(page.locator("#org-switcher")).toBeEnabled({ timeout: 60_000 });
            replacedCookie = (await context.cookies())
                .map((cookie) => `${cookie.name}=${cookie.value}`)
                .join("; ");
            replacedOrg = orgO;
            expect(await pickOrg(page, orgB), "switch-org to B").toBe(200);
            switchedAt = Date.now();
            await newSessionRefreshesOnceAndStays(page, orgB, switchedAt);
        } finally {
            await context.close();
        }
    });

    // The positive side: it passes only when the switch really wrote the mark and the read really read it. The OLD
    // pair is at least 60 s old here (asserted), so the read refreshes; that refresh is refused (auth-service
    // superseded that session), so without the mark the read writes the cleared session; with it the read writes NO
    // session cookie and answers the session as it came. Without Valkey (REDIS_URL unset) or with the mark write off,
    // this cell fails. A younger old pair would not refresh and the cell would pass without the mark.
    test("the OLD (replaced) cookie IS held within 120 s: no session cookie written [behind a flag]", async ({
        request,
    }) => {
        expect(replacedCookie, "the switch-org cell kept the replaced session's cookie").not.toBe(
            "",
        );
        expect(Date.now() - switchedAt, "still inside the 120 s mark").toBeLessThan(110_000);
        expect(
            Date.now() - replacedIssuedBy,
            "the replaced pair is refresh-eligible (at least 60 s old)",
        ).toBeGreaterThanOrEqual(ELIGIBLE_AFTER_MS);
        const res = await request.get("/api/auth/session", { headers: { cookie: replacedCookie } });
        expect(res.ok(), "the replayed read answers").toBe(true);
        const written = res
            .headersArray()
            .filter((h) => h.name.toLowerCase() === "set-cookie")
            .map((h) => h.value)
            .filter((line) => /^(?:__Secure-)?authjs\.session-token(?:\.\d+)?=/.test(line));
        expect(written, "the held read writes no session cookie").toEqual([]);
        const body = (await res.json()) as { user?: { org_id?: string }; error?: string } | null;
        expect(body?.user?.org_id, "the held read answers the session as it came").toBe(
            replacedOrg,
        );
        expect(body?.error, "no refresh error reaches the answer").toBeUndefined();
    });

    test("change-password: the new session refreshes once inside 120 s and stays signed in [behind a flag]", async ({
        browser,
        request,
        baseURL,
    }) => {
        const org = await createOrg(request, superToken, "Hold P");
        const email = testEmail("hold-password");
        const userId = await createUserWithoutOrg(request, superToken, email, { anyBackend: true });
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
            const changedAt = Date.now();
            await expect(page.getByText("Password changed.", { exact: false })).toBeVisible();
            await newSessionRefreshesOnceAndStays(page, org, changedAt);
        } finally {
            await context.close();
        }
    });

    test("onboard: the new session refreshes once inside 120 s and stays signed in [behind a flag]", async ({
        browser,
        request,
        baseURL,
    }) => {
        test.skip(
            process.env.LIVE_GUIDED_ONBOARDING !== "1",
            "NOT RUN: set LIVE_GUIDED_ONBOARDING=1 (web guided onboarding) for the onboard step; the user is made orgless on either backend",
        );
        const email = testEmail("hold-onboard");
        await createUserWithoutOrg(request, superToken, email, { anyBackend: true });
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
            const onboardedAt = Date.now();
            const org = await sessionOrgId(page);
            expect(org, "the session names the new workspace").not.toBe("");
            await newSessionRefreshesOnceAndStays(page, org, onboardedAt);
        } finally {
            await context.close();
        }
    });
});
