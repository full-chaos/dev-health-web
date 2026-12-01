/**
 * CHAOS-13290: multi-org data visibility, against the real backend (auth-service) and the web server.
 * Run with playwright.live.config.ts (baseURL = http://127.0.0.1:3002), in the auth-journeys job (the per-address login limit).
 *
 * One user is admin in organizations O and B. A connection (credential) is created in each, under one name per organization.
 * The user signs in with O: the Connections page (web, server-rendered with the session organization) names O's connection and
 * not B's. After the switch to B it names B's and not O's, and after the switch back O's again. The backend leg is the control:
 * a token scoped to O lists only O's connection, a token scoped to B only B's.
 */
import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { authHeaders, getSuperuserToken, liveBackendUrl, testEmail } from "./helpers";
import {
    MULTI_ORG_PASSWORD,
    addMember,
    createOrg,
    createUserWithoutOrg,
    expectAnswer,
    pickOrg,
    sessionOrgId,
    signInWithOrg,
} from "./multi-org.helpers";

// One UI sign-in, two API logins and one superuser login for the file; retries must not spend the login budget.
test.describe.configure({ mode: "serial", retries: 0 });
test.setTimeout(180_000);

const CONNECTIONS = "/org/admin/integrations";

// A login scoped to one organization: the login route takes the organization the token is for.
async function tokenFor(request: APIRequestContext, email: string, orgId: string): Promise<string> {
    const res = await request.post(`${liveBackendUrl}/api/v1/auth/login`, {
        data: { email, password: MULTI_ORG_PASSWORD, org_id: orgId },
    });
    await expectAnswer(res, [200], "the organization-scoped login");
    const body = (await res.json()) as { access_token?: string; user?: { org_id?: string } };
    expect(body.access_token, "the organization-scoped login gave no token").toBeTruthy();
    return body.access_token as string;
}

async function createConnection(
    request: APIRequestContext,
    token: string,
    name: string,
): Promise<void> {
    await expectAnswer(
        await request.post(`${liveBackendUrl}/api/v1/admin/credentials`, {
            headers: authHeaders(token),
            data: {
                provider: "github",
                name,
                credentials: { token: "fake-token-for-testing" },
                config: { org: "test-org" },
            },
        }),
        [200, 201],
        `creating the connection ${name}`,
    );
}

async function connectionNames(request: APIRequestContext, token: string): Promise<string[]> {
    const res = await request.get(`${liveBackendUrl}/api/v1/admin/credentials`, {
        headers: authHeaders(token),
    });
    await expectAnswer(res, [200], "listing connections");
    const data = (await res.json()) as unknown;
    const list = Array.isArray(data) ? data : ((data as { items?: unknown[] }).items ?? []);
    return (list as Array<{ name?: string }>).map((c) => c.name ?? "");
}

// The Connections page of the session organization: its text after a fresh load.
async function connectionsText(page: Page): Promise<string> {
    await page.goto(CONNECTIONS);
    await expect(page.getByRole("heading", { name: "Connections" })).toBeVisible({
        timeout: 60_000,
    });
    return page.locator("body").innerText();
}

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

test.describe("multi-org data visibility", () => {
    const email = testEmail("multiorg");
    const stamp = Date.now();
    const nameO = `visibility-o-${stamp}`;
    const nameB = `visibility-b-${stamp}`;
    let orgO = "";
    let orgB = "";
    let tokenO = "";
    let tokenB = "";
    let page: Page;

    test.beforeAll(async ({ browser, request }, testInfo) => {
        const superToken = (await getSuperuserToken(request)) ?? "";
        expect(superToken, "the superuser could not sign in").not.toBe("");
        orgO = await createOrg(request, superToken, "Visibility O");
        orgB = await createOrg(request, superToken, "Visibility B");
        const userId = await createUserWithoutOrg(request, superToken, email);
        await addMember(request, superToken, orgO, userId, "admin", "adding the user to O");
        await addMember(request, superToken, orgB, userId, "admin", "adding the user to B");
        tokenO = await tokenFor(request, email, orgO);
        tokenB = await tokenFor(request, email, orgB);
        await createConnection(request, tokenO, nameO);
        await createConnection(request, tokenB, nameB);
        page = await signedInPage(browser, testInfo.project.use.baseURL, email, orgO);
        await page.goto(CONNECTIONS);
        await expect(page.locator("#org-switcher")).toBeEnabled({ timeout: 60_000 });
    });

    test.afterAll(async () => {
        await page?.context().close();
    });

    test("backend: a token scoped to O lists only O's connection, a token scoped to B only B's", async ({
        request,
    }) => {
        const inO = await connectionNames(request, tokenO);
        expect(inO, "connections in O").toContain(nameO);
        expect(inO, "connections in O must not hold B's").not.toContain(nameB);
        const inB = await connectionNames(request, tokenB);
        expect(inB, "connections in B").toContain(nameB);
        expect(inB, "connections in B must not hold O's").not.toContain(nameO);
    });

    test("session in O: the Connections page names O's connection and not B's", async () => {
        expect(await sessionOrgId(page), "session org").toBe(orgO);
        const text = await connectionsText(page);
        expect(text, "the page in O").toContain(nameO);
        expect(text, "the page in O must not name B's connection").not.toContain(nameB);
    });

    test("switched to B: the page names B's connection and not O's", async () => {
        expect(await pickOrg(page, orgB), "switch-org to B").toBe(200);
        await expect
            .poll(() => sessionOrgId(page), { message: "session org after O -> B" })
            .toBe(orgB);
        const text = await connectionsText(page);
        expect(text, "the page in B").toContain(nameB);
        expect(text, "the page in B must not name O's connection").not.toContain(nameO);
    });

    test("switched back to O: the page names O's connection again and not B's", async () => {
        await expect(page.locator("#org-switcher")).toBeEnabled();
        expect(await pickOrg(page, orgO), "switch-org back to O").toBe(200);
        await expect
            .poll(() => sessionOrgId(page), { message: "session org after B -> O" })
            .toBe(orgO);
        const text = await connectionsText(page);
        expect(text, "the page back in O").toContain(nameO);
        expect(text, "the page back in O must not name B's connection").not.toContain(nameB);
    });
});
