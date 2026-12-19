import { expect, test, type Request } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

test("public actions count once and never send credentials or referring URLs", async ({
    page,
    context,
    baseURL,
}) => {
    const requests: Request[] = [];
    const steps: string[] = [];
    await context.addCookies([{ name: "private", value: "secret", url: baseURL! }]);
    page.on("response", (response) => {
        if (new URL(response.url()).pathname !== "/marketing/events") return;
        const request = response.request();
        requests.push(request);
        steps.push(
            response.status() === 204
                ? request.headers()["x-marketing-step"]
                : String(response.status()),
        );
    });
    await page.goto("/?private=secret");
    await expect.poll(() => steps).toContain("sample_shown");
    await page.getByRole("link", { name: "See a sample investigation" }).press("Enter");
    await expect.poll(() => steps).toContain("sample_opened");
    await page.getByRole("radio", { name: "Rollout missing" }).check();
    await expect.poll(() => steps).toContain("evidence_viewed");
    await page.getByRole("radio", { name: "Rollout recorded" }).check();
    await page.goto("/marketing/pricing");
    // Exercise real handlers without following external links or starting checkout.
    await page.evaluate(() => {
        document.addEventListener("click", (event) => event.preventDefault(), true);
    });
    const main = page.getByRole("main");
    const guide = main.getByRole("link", { name: "Self-hosting guide", exact: true }).first();
    await guide.scrollIntoViewIfNeeded();
    await expect.poll(() => steps).toContain("community_shown");
    await guide.click();
    await guide.click();
    await main.getByRole("link", { name: "Try hosted Team" }).click();
    await main.getByRole("link", { name: "Contact sales", exact: true }).first().click();
    const expected = [
        "sample_shown",
        "sample_activated",
        "sample_opened",
        "evidence_viewed",
        "community_shown",
        "community_selected",
        "guide_outbound",
        "team_shown",
        "team_selected",
        "enterprise_shown",
        "enterprise_selected",
    ];
    await expect.poll(() => [...steps].sort()).toEqual(expected.sort());
    for (const request of requests) {
        const headers = await request.allHeaders();
        expect(headers.cookie).toBeUndefined();
        expect(headers.referer).toBeUndefined();
        expect(request.postData()).toBeNull();
        expect(request.method()).toBe("POST");
        expect(request.url()).toBe(new URL("/marketing/events", baseURL).href);
    }
});

test("rendering the example after exposure does not imply a link activation", async ({ page }) => {
    const steps: string[] = [];
    page.on("request", (request) => {
        if (new URL(request.url()).pathname === "/marketing/events") {
            steps.push(request.headers()["x-marketing-step"]);
        }
    });
    await page.goto("/");
    await expect.poll(() => steps).toContain("sample_shown");
    await page.goto("/marketing/context-fabric/use-cases");
    await expect.poll(() => steps).toContain("sample_opened");
    expect(steps).not.toContain("sample_activated");

    await page.goto("/");
    await page.getByRole("link", { name: "See a sample investigation" }).click();
    await expect.poll(() => steps).toContain("sample_activated");
    await expect(page.getByRole("radio", { name: "Rollout missing" })).toBeVisible();
    expect(steps).toEqual(["sample_shown", "sample_opened", "sample_activated"]);
});
