/**
 * CHAOS-13290: org switch through the server session exchange, against the real backend (auth-service).
 * Run with playwright.live.config.ts (baseURL = http://127.0.0.1:3002), in the auth-journeys job (the per-address login limit).
 *
 * One user holds a membership in organizations O and B. The user signs in with O, then switches with the shell's organization
 * select: the browser POSTs /api/auth/switch-org and applies the sealed handoff it answers, so /api/auth/session shows the new
 * organization only when web sent the session access token and go-api forwarded the switch to auth-service (the CHAOS-13529
 * defect answered every switch 401).
 */
import { readFileSync } from "node:fs";

import { expect, test, type Browser, type Page } from "@playwright/test";
import { getSuperuserToken, testEmail } from "./helpers";
import {
    addMember,
    createOrg,
    createUserWithoutOrg,
    pickOrg,
    removeMember,
    sessionOrgId,
    signInWithOrg,
} from "./multi-org.helpers";

// One UI sign-in and one superuser login for the whole file; retries must not spend the login budget.
test.describe.configure({ mode: "serial", retries: 0 });
test.setTimeout(180_000);

const SWITCH_ROUTE = "/api/auth/switch-org";

// The one UI sign-in of the file; every cell below uses this session.
async function signedInPage(
    browser: Browser,
    baseURL: string | undefined,
    email: string,
    orgId: string,
): Promise<Page> {
    const page = await (await browser.newContext({ baseURL })).newPage();
    await signInWithOrg(page, email, orgId);
    return page;
}

test.describe("org switch", () => {
    let superToken = "";
    let userId = "";
    let orgO = "";
    let orgB = "";
    let orgC = "";
    const email = testEmail("orgswitch");

    let page: Page;

    test.beforeAll(async ({ browser, request }, testInfo) => {
        superToken = (await getSuperuserToken(request)) ?? "";
        expect(superToken, "the superuser could not sign in").not.toBe("");
        orgO = await createOrg(request, superToken, "Switch O");
        orgB = await createOrg(request, superToken, "Switch B");
        orgC = await createOrg(request, superToken, "Switch C");
        userId = await createUserWithoutOrg(request, superToken, email);
        await addMember(request, superToken, orgO, userId, "member", "adding the user to O");
        await addMember(request, superToken, orgB, userId, "member", "adding the user to B");
        // The user is in O and B only: C is an organization the user never joined.
        page = await signedInPage(browser, testInfo.project.use.baseURL, email, orgO);
        await page.goto("/dashboard");
        await expect(page.locator("#org-switcher")).toBeEnabled({ timeout: 60_000 });
    });

    test.afterAll(async () => {
        await page?.context().close();
    });

    test("a member of O and B switches O -> B -> O and the session follows", async () => {
        expect(await pickOrg(page, orgB), "switch-org to B").toBe(200);
        await expect
            .poll(() => sessionOrgId(page), { message: "session org after O -> B" })
            .toBe(orgB);

        await expect(page.locator("#org-switcher")).toBeEnabled();
        expect(await pickOrg(page, orgO), "switch-org back to O").toBe(200);
        await expect
            .poll(() => sessionOrgId(page), { message: "session org after B -> O" })
            .toBe(orgO);
    });

    // CHAOS-14882: a session read in flight while the page's update() answers must not write the old organization back.
    test("the session follows 10 switches while a second channel keeps reading the session", async () => {
        let reading = true;
        let reads = 0;
        const reader = (async () => {
            while (reading) {
                await sessionOrgId(page);
                reads += 1;
            }
        })();
        try {
            for (let i = 0; i < 10; i += 1) {
                const target = i % 2 === 0 ? orgB : orgO;
                await expect(page.locator("#org-switcher")).toBeEnabled();
                expect(await pickOrg(page, target), `switch ${i + 1}`).toBe(200);
                await expect
                    .poll(() => sessionOrgId(page), {
                        message: `session org after switch ${i + 1}`,
                    })
                    .toBe(target);
            }
        } finally {
            reading = false;
            await reader;
        }
        expect(reads, "the second channel read the session during the switches").toBeGreaterThan(
            10,
        );
    });

    // CHAOS-14898: a switch made right after the page loaded, while next-auth's session provider may still be
    // loading (its update() is then a no-op), still switches once and the session follows.
    test("a switch right after page load switches once and the session follows", async () => {
        await page.reload();
        await expect(page.locator("#org-switcher")).toBeEnabled({ timeout: 60_000 });
        expect(await pickOrg(page, orgB), "switch-org to B right after the page load").toBe(200);
        await expect
            .poll(() => sessionOrgId(page), {
                message: "session org after the switch right after load",
            })
            .toBe(orgB);
        await expect(page.getByText("Could not switch organization")).toHaveCount(0);
        // Back to O for the cells below.
        await page.reload();
        await expect(page.locator("#org-switcher")).toBeEnabled({ timeout: 60_000 });
        expect(await pickOrg(page, orgO), "switch-org back to O right after the page load").toBe(
            200,
        );
        await expect
            .poll(() => sessionOrgId(page), { message: "session org after switching back" })
            .toBe(orgO);
    });

    test("an org the user never joined is refused and the session stays", async () => {
        const res = await page.request.post(SWITCH_ROUTE, { data: { org_id: orgC } });
        expect(res.status(), "switch-org to an organization with no membership row").toBe(403);
        expect(await sessionOrgId(page), "session org after the refused switch").toBe(orgO);
    });

    test("a membership removed after the page loaded is refused and the session stays", async ({
        request,
    }) => {
        // The select still lists B (loaded before the removal): web must not trust that list.
        await removeMember(request, superToken, orgB, userId, "removing the user from B");

        expect(await pickOrg(page, orgB), "switch-org to B after the membership was removed").toBe(
            403,
        );
        await expect(page.getByText("Could not switch organization")).toBeVisible();
        expect(await sessionOrgId(page), "session org after the refused switch").toBe(orgO);
    });

    // CHAOS-14884: a measurement that did not happen must fail. If web cannot reach Valkey in this pass, the supersede
    // hold is off (fail-open) and the switch cells above pass for the wrong reason. The switches above marked the
    // replaced sessions; the web server log of the pass must hold no "session supersede record unavailable" line.
    test("web reached Valkey for the switches above (no supersede warning in the web log) [behind a flag] @forced-refresh", async () => {
        test.skip(
            !process.env.LIVE_WEB_LOG,
            "NOT RUN: set LIVE_WEB_LOG (the web server log of this pass); a venue without it checks Valkey another way",
        );
        // The marks were written before each switch answered; give the piped log a moment to flush.
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        const log = readFileSync(process.env.LIVE_WEB_LOG!, "utf8");
        expect(log.length, "the web server log of this pass is not empty").toBeGreaterThan(0);
        expect(
            log.includes("POST /api/auth/switch-org"),
            "the log holds the switches of this file",
        ).toBe(true);
        expect(
            log.split("session supersede record unavailable").length - 1,
            "web logged no Valkey warning for the supersede marks (REDIS_URL set and reachable)",
        ).toBe(0);
    });
});
