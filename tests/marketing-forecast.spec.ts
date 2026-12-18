import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

for (const entry of ["Solutions", "direct"]) {
    test(`public forecast from ${entry} compares scope without signing in`, async ({ page }) => {
        if (entry === "Solutions") {
            await page.goto("/marketing");
            await page
                .getByRole("main")
                .getByRole("link", { name: /what can we finish/i })
                .click();
        } else {
            await page.goto("/marketing/vp-engineering");
        }

        const main = page.getByRole("main");
        await expect(main.getByRole("heading", { level: 1 })).toHaveText(
            "What can we finish with the capacity we have?",
        );
        await expect(main.getByRole("link", { name: "See pricing" })).toHaveAttribute(
            "href",
            "/marketing/pricing",
        );
        await main.getByRole("link", { name: "See a sample forecast" }).click();
        await expect(page).toHaveURL(/\/marketing\/vp-engineering#example$/);
        const sample = main.getByRole("region", { name: "Checkout completion forecast" });
        await expect(sample).toBeInViewport();
        await expect(sample.getByText(/synthetic data/i)).toBeVisible();
        await expect(sample.getByText(/15 April.*12 May 2026/)).toBeVisible();
        await expect(sample.getByText(/at least 14 days/i)).toBeVisible();
        const answer = sample.getByRole("status");
        await expect(answer).toContainText("29 May");
        await expect(answer).toContainText("2 June");
        await expect(answer).toContainText("5 June");
        const current = sample.getByRole("radio", { name: "12 items" });
        await expect(current).toBeChecked();
        await current.press("ArrowRight");
        await expect(sample.getByRole("radio", { name: "18 items" })).toBeChecked();
        await expect(answer).toContainText("6 June");
        await expect(answer).toContainText("11 June");
        await expect(answer).toContainText("15 June");
        await expect(answer.getByRole("definition")).toHaveText(["6 June", "11 June", "15 June"]);
        await current.check();
        await expect(answer).toContainText("2 June");
        await expect(main.getByText("Operating Review (preview)", { exact: true })).toBeVisible();
        for (const width of [320, 390, 1280]) {
            await page.setViewportSize({ width, height: 844 });
            for (const size of [100, 200]) {
                await page.evaluate((pct) => {
                    document.documentElement.style.fontSize = pct + "%";
                }, size);
                expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
            }
        }
    });
}
