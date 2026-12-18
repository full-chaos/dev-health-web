import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

const guide = "https://docs.fullchaos.dev/operate/install/";
const destinations = [
    ["Self-hosting guide", guide],
    ["License", "https://github.com/full-chaos/dev-health-ops/blob/main/LICENSE.md"],
    ["Evaluate locally", guide + "local-evaluation/"],
    ["Install for production", guide + "production/"],
    ["Create the first admin", "https://docs.fullchaos.dev/reference/cli/#create-the-first-admin"],
    ["Verify the first sync", guide + "verify-health/"],
] as const;

for (const slug of [
    "pricing",
    "cto-architecture",
    "vp-engineering",
    "engineering-manager",
    "platform-devex",
]) {
    test(`${slug} gives signed-out visitors a direct Community install path`, async ({ page }) => {
        await page.goto("/marketing/" + slug);
        const main = page.getByRole("main");
        const section = main.getByRole("region", { name: "Install Community", exact: true });
        await expect(section).toBeVisible();
        await expect(section).toContainText("on your own deployment");
        await expect(section.locator('a[href^="/auth/"]')).toHaveCount(0);
        const links = main.getByRole("link", { name: "Self-hosting guide", exact: true });
        await expect(links).toHaveCount(slug === "pricing" ? 2 : 1);
        for (const link of await links.all()) await expect(link).toHaveAttribute("href", guide);
        for (const [name, url] of destinations) {
            await expect(section.getByRole("link", { name, exact: true })).toHaveAttribute(
                "href",
                url,
            );
        }
        const install = section.getByRole("link", { name: "Self-hosting guide", exact: true });
        await install.focus();
        await page.keyboard.press("Tab");
        await expect(section.getByRole("link", { name: "License", exact: true })).toBeFocused();
        await page.keyboard.press("Shift+Tab");
        await expect(install).toBeFocused();
    });
}
