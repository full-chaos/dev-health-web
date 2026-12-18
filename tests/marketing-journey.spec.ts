import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });

test("a visitor can follow a change from Home to a hosted Team signup by keyboard", async ({
    page,
}) => {
    // Follow the actual handoffs in one anonymous session. A direct visit to a
    // downstream page would hide a lost fragment, auth redirect or plan choice.
    await page.goto("/");
    const main = page.getByRole("main");
    await main.getByRole("link", { name: "See a sample investigation" }).press("Enter");
    await expect(page).toHaveURL("/marketing/context-fabric/use-cases#investigation");
    const investigation = main.locator("#investigation");
    await expect(investigation).toBeInViewport();
    await investigation.getByRole("radio", { name: "Rollout recorded" }).press("ArrowRight");
    await expect(investigation.getByRole("status")).toContainText(/unconfirmed/i);

    await investigation.getByRole("link", { name: /Platform \/ DevEx/i }).press("Enter");
    await main.getByRole("link", { name: "Trace a slow change" }).press("Enter");
    await expect(page).toHaveURL(/\/marketing\/platform-devex#example$/);
    await expect(main.locator("#example")).toBeInViewport();
    await main.getByRole("link", { name: "See pricing" }).press("Enter");

    await expect(page).toHaveURL("/marketing/pricing");
    const team = main.getByRole("article", { name: "Team", exact: true });
    await team.getByRole("link", { name: "Try hosted Team" }).press("Enter");
    await expect(page).toHaveURL("/auth/signup?plan=team&trial=true");
    await expect(main.getByRole("heading", { name: /hosted Team trial/i })).toBeVisible();
    await main.getByRole("link", { name: "Sign In", exact: true }).press("Enter");
    await expect(page).toHaveURL("/auth/signin?plan=team&trial=true");
});
