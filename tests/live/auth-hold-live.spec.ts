/**
 * CHAOS-14884: the routes that replace the session (switch-org, change-password, onboard) mark the OLD session; a
 * read that carries the old session writes nothing for 120 s. These cells pin the other side against the real
 * issuer: the NEW session survives the replacement, and its first refresh is written.
 *
 * Venue: auth-service with AUTH_ACCESS_TOKEN_LIFETIME=6m. Web refreshes a token min(5 min, half its lifetime) before
 * its exp (CHAOS-14908), so a 6 min pair is refresh-eligible 180 s after it was issued, after the 120 s mark: inside
 * the mark the new session's reads neither refresh nor write the cookie (a plain read writes none since CHAOS-14882)
 * and the user stays; after it, its first refresh is written and the next read at once writes nothing. That the
 * hold never holds the new session's write inside the mark cannot be shown live (no new-session read writes there);
 * it is pinned by the unit cells (session-supersede-hold.test.ts). The positive cell replays the OLD cookie inside
 * the mark once its 60 s validation is due: auth-service refuses the superseded session, so without the mark the
 * read writes the ended session; with it the read writes nothing. Without the venue the cells are skipped by name,
 * never passed.
 */
import {
    expect,
    test,
    type APIRequestContext,
    type BrowserContext,
    type Page,
} from "@playwright/test";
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
test.setTimeout(300_000);

const FORCED_REFRESH = process.env.LIVE_FORCED_REFRESH === "1";
// The live skip gate (ci/live-e2e-skip-gate.mjs) lists a skipped case as NOT RUN only when its own title carries
// "[behind a flag]" and its skip reason starts with "NOT RUN"; any other skip fails the pass.
const NO_VENUE =
    "NOT RUN: set LIVE_FORCED_REFRESH=1 with auth-service AUTH_ACCESS_TOKEN_LIFETIME=6m: a pair then refreshes 180 s after it was issued";
// The 6 min venue pair is refresh-eligible 180 s after it was issued (6 min - min(5 min, 3 min)), plus 1 s.
const ELIGIBLE_AFTER_MS = 181_000;
// Web validates a session at most every 60 s (VALIDATION_INTERVAL_MS, plus its per-process memo), plus 2 s.
const VALIDATION_DUE_MS = 62_000;
// The supersede mark lives 120 s (src/lib/sessionSupersede.ts SUPERSEDE_TTL_SECONDS); asserts keep 10 s of room.
const INSIDE_MARK_MS = 110_000;

/** The session cookie as the browser holds it (every chunk, in order). */
async function sessionCookie(page: Page): Promise<string> {
    const cookies = await page.context().cookies();
    return cookies
        .filter((c) => /^(?:__Secure-)?authjs\.session-token(?:\.\d+)?$/.test(c.name))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((c) => c.value)
        .join("");
}

async function readOrgAndCookie(page: Page): Promise<{ org: string; cookie: string }> {
    const org = await sessionOrgId(page);
    return { org, cookie: await sessionCookie(page) };
}

/** Inside the 120 s mark (a read at once and one 65 s later): the new session's reads write nothing and it stays. */
async function newSessionWritesNothingInsideMark(
    page: Page,
    wantOrg: string,
    replacedAt: number,
): Promise<void> {
    const before = await sessionCookie(page);
    expect(before, "a session cookie after the replacing call").not.toBe("");
    const first = await readOrgAndCookie(page);
    expect(first.org, "session org at once").toBe(wantOrg);
    expect(first.cookie, "a read at once writes nothing").toBe(before);
    const wait = replacedAt + 65_000 - Date.now();
    if (wait > 0) await page.waitForTimeout(wait);
    const later = await readOrgAndCookie(page);
    expect(Date.now() - replacedAt, "the later read is inside the 120 s mark").toBeLessThan(
        INSIDE_MARK_MS,
    );
    expect(later.org, "session org 65 s after the replacing call").toBe(wantOrg);
    expect(later.cookie, "a read 65 s later neither refreshes nor writes").toBe(before);
}

/** After the mark: once the pair is refresh-eligible, read 1's refresh is written, read 2 at once writes nothing. */
async function newSessionFirstRefreshWritten(
    page: Page,
    wantOrg: string,
    replacedAt: number,
): Promise<void> {
    const before = await sessionCookie(page);
    const wait = replacedAt + ELIGIBLE_AFTER_MS - Date.now();
    if (wait > 0) await page.waitForTimeout(wait);
    const read1 = await readOrgAndCookie(page);
    expect(read1.org, "session org at read 1").toBe(wantOrg);
    expect(read1.cookie, "read 1 refreshed and its rotated pair was written").not.toBe(before);
    const read2 = await readOrgAndCookie(page);
    expect(read2.org, "session org at read 2").toBe(wantOrg);
    expect(read2.cookie, "read 2 did not refresh (a fresh pair, no chain)").toBe(read1.cookie);
    const res = await page.request.get("/api/auth/session");
    const body = (await res.json()) as { user?: { org_id?: string }; error?: string } | null;
    expect(body?.error, "no session error after the refresh").toBeUndefined();
    expect(body?.user?.org_id, "still signed in on the new session").toBe(wantOrg);
}

/**
 * A superuser access token taken when a cell starts: on the 6 min venue a token taken once for the file expires before
 * the later cells (the cells wait up to ~3 min each), and the admin calls then fail.
 */
async function freshSuperToken(request: APIRequestContext): Promise<string> {
    const token = (await getSuperuserToken(request)) ?? "";
    expect(token, "the superuser could not sign in").not.toBe("");
    return token;
}

// Tagged @forced-refresh: the --forced-refresh venue runs the auth-journeys tier with LIVE_GUIDED_ONBOARDING=1, whose
// grep keeps @guided and @forced-refresh tests (playwright.live.config.ts); every other pass keeps them too and they
// skip there BY NAME (never dropped silently). Every cell registers a user with no membership on either backend
// (createUserWithoutOrg anyBackend: an auto-created org is dropped, none is accepted); the switch-org and
// change-password cells then create their own orgs and add the user as a member.
test.describe("the new session is never held (CHAOS-14884) @forced-refresh", () => {
    test.skip(!FORCED_REFRESH, NO_VENUE);

    // The switch-org cell keeps the cookie it held BEFORE the switch (the replaced session O) for the positive cell.
    let replacedCookie = "";
    let replacedOrg = "";
    let switchedAt = 0;
    // The switch-org cells share one browser session: the inside-mark cell opens it, the after-mark cell closes it.
    let switchContext: BrowserContext | undefined;
    let switchPage: Page | undefined;
    let switchOrg = "";
    test.afterAll(async () => {
        await switchContext?.close();
    });

    test("switch-org: inside the 120 s mark the new session's reads write nothing and it stays signed in [behind a flag]", async ({
        browser,
        request,
        baseURL,
    }) => {
        const superToken = await freshSuperToken(request);
        const orgO = await createOrg(request, superToken, "Hold O");
        const orgB = await createOrg(request, superToken, "Hold B");
        const email = testEmail("hold-switch");
        const userId = await createUserWithoutOrg(request, superToken, email, { anyBackend: true });
        await addMember(request, superToken, orgO, userId, "member", "adding the user to O");
        await addMember(request, superToken, orgB, userId, "member", "adding the user to B");
        switchContext = await browser.newContext({ baseURL });
        const page = await switchContext.newPage();
        switchPage = page;
        await signInWithOrg(page, email, orgO);
        await page.goto("/dashboard");
        await expect(page.locator("#org-switcher")).toBeEnabled({ timeout: 60_000 });
        replacedCookie = (await switchContext.cookies())
            .map((cookie) => `${cookie.name}=${cookie.value}`)
            .join("; ");
        replacedOrg = orgO;
        expect(await pickOrg(page, orgB), "switch-org to B").toBe(200);
        switchedAt = Date.now();
        switchOrg = orgB;
        await newSessionWritesNothingInsideMark(page, orgB, switchedAt);
    });

    // The positive side: it passes only when the switch really wrote the mark and the read really read it. The OLD
    // cookie's 60 s validation is due here (its last read was at or before the switch), so the read validates; auth-
    // service refuses the superseded session, so without the mark the read writes the ended session; with it the read
    // writes NO session cookie and answers the session as it came. Without Valkey (REDIS_URL unset) or with the mark
    // write off, this cell fails.
    test("the OLD (replaced) cookie IS held within 120 s: no session cookie written [behind a flag]", async ({
        request,
    }) => {
        expect(replacedCookie, "the switch-org cell kept the replaced session's cookie").not.toBe(
            "",
        );
        const wait = switchedAt + VALIDATION_DUE_MS - Date.now();
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        expect(Date.now() - switchedAt, "still inside the 120 s mark").toBeLessThan(INSIDE_MARK_MS);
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
        expect(body?.error, "no validation or refresh error reaches the answer").toBeUndefined();
    });

    test("switch-org: after the mark the new session's first refresh is written and it stays signed in [behind a flag]", async () => {
        expect(switchPage, "the inside-mark cell opened the switched session").toBeDefined();
        try {
            await newSessionFirstRefreshWritten(switchPage!, switchOrg, switchedAt);
        } finally {
            await switchContext?.close();
            switchContext = undefined;
        }
    });

    test("change-password: the new session writes nothing inside the 120 s mark, then its first refresh is written and it stays signed in [behind a flag]", async ({
        browser,
        request,
        baseURL,
    }) => {
        const superToken = await freshSuperToken(request);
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
            await newSessionWritesNothingInsideMark(page, org, changedAt);
            await newSessionFirstRefreshWritten(page, org, changedAt);
        } finally {
            await context.close();
        }
    });

    test("onboard: the new session writes nothing inside the 120 s mark, then its first refresh is written and it stays signed in [behind a flag]", async ({
        browser,
        request,
        baseURL,
    }) => {
        test.skip(
            process.env.LIVE_GUIDED_ONBOARDING !== "1",
            "NOT RUN: set LIVE_GUIDED_ONBOARDING=1 (web guided onboarding) for the onboard step; the user is made orgless on either backend",
        );
        const email = testEmail("hold-onboard");
        const superToken = await freshSuperToken(request);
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
            await newSessionWritesNothingInsideMark(page, org, onboardedAt);
            await newSessionFirstRefreshWritten(page, org, onboardedAt);
        } finally {
            await context.close();
        }
    });
});
