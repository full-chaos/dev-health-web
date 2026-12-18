import { expect, test, type Page } from "@playwright/test";

async function openHotspots(page: Page) {
    await page.goto("/marketing/cto-architecture");
    const link = page.getByRole("link", { name: "Open Hotspots", exact: true });
    await expect(link).toHaveAccessibleDescription("Account required");
    await expect(page.getByText(/Sign in to open/i)).toHaveCount(0);
    await link.click();
}

test.describe("role card without a session", () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test("preserves the selected tab in the sign-in callback", async ({ page }) => {
        await openHotspots(page);
        await expect(page).toHaveURL(
            (url) =>
                url.pathname === "/auth/signin" &&
                url.searchParams.get("callbackUrl") === "/complexity?tab=hotspots",
        );
    });
});

test("a signed-in visitor can open the same tab directly", async ({ page }) => {
    await openHotspots(page);
    await expect(page).toHaveURL(
        (url) => url.pathname === "/complexity" && url.searchParams.get("tab") === "hotspots",
    );
    await expect(
        page.getByRole("heading", { name: "Complexity Trends", exact: true }),
    ).toBeVisible();
});
