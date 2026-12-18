import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

test("Solutions leads to a public hotspot with a separate pricing path", async ({ page }) => {
    await page.goto("/marketing");
    await page
        .getByRole("main")
        .getByRole("link", { name: /which changes deserve a closer review/i })
        .click();
    await expect(page).toHaveURL(/\/marketing\/cto-architecture$/);
    await expect(
        page.getByRole("heading", { level: 1, name: "Which changes deserve a closer review?" }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "See pricing", exact: true })).toHaveAttribute(
        "href",
        "/marketing/pricing",
    );
    await page.getByRole("link", { name: "Inspect a sample hotspot" }).click();
    await expect(page).toHaveURL(/\/marketing\/cto-architecture#example$/);
    await expect(page.locator("#example")).toBeInViewport();
});

test("a direct visitor can distinguish change concentration from incident cause", async ({
    page,
}) => {
    await page.goto("/marketing/cto-architecture#example");
    const example = page.getByRole("region", { name: "Checkout validation" });
    await expect(example).toBeInViewport();
    for (const fact of [
        "Synthetic data",
        "validation.ts",
        "adapter.ts",
        "6 of 8 releases",
        "Payments owns",
        "PR #318",
        "SHOP-42",
        "10:42",
        "10:56",
        "The cause remains open",
    ]) {
        await expect(example).toContainText(fact);
    }
    await expect(page.getByRole("link", { name: "Open Hotspots" })).toHaveAttribute(
        "href",
        "/complexity?tab=hotspots",
    );
    await expect(page.getByRole("link", { name: "Open Churn and Ownership" })).toHaveAttribute(
        "href",
        "/code",
    );
    await expect(page.getByTestId("no-surveillance-contract")).toBeVisible();
});
