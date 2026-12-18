import { expect, test } from "@playwright/test";

test("signed-in pricing shows a contact path for each paid plan without an unverified price", async ({
    page,
}) => {
    await page.goto("/marketing/pricing");
    await expect(page.getByRole("heading", { name: /simple, transparent pricing/i })).toBeVisible();
    for (const [plan, action] of [
        ["Team", "Contact us for pricing"],
        ["Enterprise", "Contact sales"],
    ]) {
        const card = page.getByRole("article", { name: plan, exact: true });
        await expect(card.locator('a[href^="mailto:"]')).toHaveCount(1);
        await expect(card.getByRole("link", { name: action, exact: true })).toHaveAttribute(
            "href",
            "mailto:support@fullchaos.studio",
        );
        await expect(card).not.toContainText(/\$49|\$129|per contributor/i);
    }
});

test("superadmin billing plan management supports CRUD and sync", async ({ page }) => {
    await page.goto("/superadmin/billing/plans");

    await expect(page.getByRole("heading", { name: "Billing Plans" })).toBeVisible();

    await page.getByPlaceholder("Plan name").fill("Growth");
    await page.getByPlaceholder("Plan key").fill("growth");
    await page.getByPlaceholder("Tier").fill("team");
    await page.getByPlaceholder("Display order").fill("4");
    await page.getByPlaceholder("Description").fill("Growth plan for scaling teams");
    await page
        .locator("textarea[placeholder*='interval']")
        .fill('[{"interval":"monthly","amount":6900,"currency":"usd"}]');
    await page.getByRole("button", { name: "Create plan" }).click();

    await expect(page.getByRole("heading", { name: "Growth" })).toBeVisible();

    const growthCard = page.locator("article", {
        has: page.getByRole("heading", { name: "Growth" }),
    });
    await growthCard.getByRole("button", { name: "Edit" }).click();
    await page.getByPlaceholder("Plan name").fill("Growth Plus");
    await page.getByRole("button", { name: "Save changes" }).click();

    await expect(page.getByRole("heading", { name: "Growth Plus" })).toBeVisible();

    const updatedCard = page.locator("article", {
        has: page.getByRole("heading", { name: "Growth Plus" }),
    });
    await updatedCard.getByRole("button", { name: "Sync Stripe" }).click();
    await expect(updatedCard.getByText("Stripe: synced", { exact: true })).toBeVisible();
    await expect(updatedCard.getByText("prod_", { exact: false })).toHaveCount(0);

    await updatedCard.getByRole("button", { name: "Archive" }).click();
    await expect(updatedCard.getByText("Status: inactive")).toBeVisible();
});
