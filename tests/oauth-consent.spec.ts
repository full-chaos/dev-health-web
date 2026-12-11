import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

// CHAOS-12260: the OAuth consent page that ACP's /authorize sends the browser to. The mock backend
// (tests/mocks/handlers.ts, POST /oauth/authorize) answers one synthetic request id per state.
// Set OAUTH_CONSENT_SHOTS to also write light and dark screenshots of each state.
const MCP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const FIRST_PARTY = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const REFUSED = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const SHOTS = process.env.OAUTH_CONSENT_SHOTS ?? "";

const referers: string[] = [];

// next dev reports request.url on localhost although the page is served on the loopback IP host, so the
// route's own-origin check (AUTH_URL unset) needs the Origin header it would see in production.
async function sendOwnOrigin(page: Page): Promise<string[]> {
    referers.length = 0;
    const origin = `http://localhost:${process.env.PLAYWRIGHT_WEB_PORT ?? "3001"}`;
    const sent: string[] = [];
    await page.route("**/api/oauth/consent", async (route) => {
        // What the browser itself sent, before the override: never "null".
        const headers = await route.request().allHeaders();
        sent.push(headers["origin"] ?? "none");
        referers.push(headers["referer"] ?? "none");
        const response = await route.fetch({ headers: { ...route.request().headers(), origin } });
        await route.fulfill({ response });
    });
    return sent;
}

async function shots(page: Page, name: string) {
    if (SHOTS === "") return;
    mkdirSync(SHOTS, { recursive: true });
    for (const mode of ["light", "dark"] as const) {
        await page.evaluate((value) => window.localStorage.setItem("theme", value), mode);
        await page.reload();
        await expect(page.locator("main h1")).toBeVisible();
        await page.screenshot({ animations: "disabled", path: join(SHOTS, `${name}-${mode}.png`) });
    }
}

test("an MCP client needs a consent click and lands on ACP's redirect after approve", async ({
    page,
}) => {
    const sent = await sendOwnOrigin(page);
    await page.goto(`/oauth/consent?request_id=${MCP}`);

    await expect(page.getByRole("heading", { name: "Example MCP Client" })).toBeVisible();
    await expect(page.getByText("https://mcp.example.test/mcp")).toBeVisible();
    await expect(page.getByText(/Organization:/)).toBeVisible();
    await expect(page).toHaveURL(/\/oauth\/consent\?request_id=/);
    await shots(page, "consent-mcp");

    const pageOrigin = new URL(page.url()).origin;
    await page.getByRole("button", { name: /approve/i }).click();
    await page.waitForURL(/\/health\?code=code-example/);
    expect(sent).toEqual([pageOrigin]);
    expect(referers).toEqual(["none"]);
});

test("deny sends the browser to ACP's access_denied redirect", async ({ page }) => {
    await sendOwnOrigin(page);
    await page.goto(`/oauth/consent?request_id=${MCP}`);

    await page.getByRole("button", { name: "Deny" }).click();
    await page.waitForURL(/\/health\?error=access_denied/);
});

test("the first-party browser client is approved with no click", async ({ page }) => {
    await page.goto(`/oauth/consent?request_id=${FIRST_PARTY}`);

    await page.waitForURL(/\/health\?code=code-example/);
});

test("a first_party flag in the URL does not skip the click for an MCP client", async ({
    page,
}) => {
    await page.goto(`/oauth/consent?request_id=${MCP}&first_party=true`);

    await expect(page.getByRole("button", { name: /approve/i })).toBeVisible();
    await expect(page).toHaveURL(/\/oauth\/consent\?/);
});

test("a refused request (impersonating or no organization) shows no buttons", async ({ page }) => {
    await page.goto(`/oauth/consent?request_id=${REFUSED}`);

    await expect(page.getByRole("heading", { name: "Request refused" })).toBeVisible();
    await expect(page.locator("main").getByRole("button")).toHaveCount(0);
    await shots(page, "consent-refused");
});
