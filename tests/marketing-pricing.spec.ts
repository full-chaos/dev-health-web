import { test, expect } from "@playwright/test";

test.describe("Marketing landing page", () => {
    test("renders hero section with key headings", async ({ page }) => {
        await page.goto("/");
        await expect(
            page.getByRole("heading", {
                name: /where is engineering work getting stuck/i,
            }),
        ).toBeVisible();
        await expect(page.getByText("Engineering intelligence", { exact: true })).toBeVisible();
    });

    test("opens the public example and comparison directly from Home", async ({ page }) => {
        await page.goto("/");
        await expect(page).toHaveTitle(
            "Where is engineering work getting stuck? | Full Chaos Dev Health",
        );
        const main = page.getByRole("main");
        await expect(main.getByRole("link", { name: "Compare plans" })).toHaveAttribute(
            "href",
            "/marketing/pricing",
        );
        await main.getByRole("link", { name: "See a sample investigation" }).click();
        await expect(page).toHaveURL(/\/marketing\/context-fabric\/use-cases#investigation$/);
        await expect(page.getByRole("radio", { name: "Rollout missing" })).toBeVisible();
    });

    test("nav contains pricing link", async ({ page }) => {
        await page.goto("/");
        const pricingLink = page.getByRole("navigation").getByRole("link", { name: "Pricing" });
        await expect(pricingLink).toBeVisible();
        await expect(pricingLink).toHaveAttribute("href", "/marketing/pricing");
    });

    test("features section renders all five capabilities", async ({ page }) => {
        await page.goto("/");
        await expect(page.getByText("What can you learn from the work?")).toBeVisible();
        await expect(page.getByText("Investment View")).toBeVisible();
        await expect(page.getByText("Flow Metrics")).toBeVisible();
        await expect(page.getByText("DORA Dashboard")).toBeVisible();
        await expect(page.getByText("Diagnostic charts")).toBeVisible();
        await expect(page.getByText("Developer Health", { exact: true })).toBeVisible();
    });

    test("personas section renders all four roles", async ({ page }) => {
        await page.goto("/");
        await expect(page.getByText("One platform, four perspectives")).toBeVisible();
        await expect(page.getByRole("heading", { name: "Individual Contributor" })).toBeVisible();
        await expect(page.getByRole("heading", { name: "Engineering Manager" })).toBeVisible();
        await expect(page.getByRole("heading", { name: "Product Manager" })).toBeVisible();
        await expect(page.getByRole("heading", { name: "Leadership" })).toBeVisible();
    });
});

test.describe("Pricing page", () => {
    test("renders pricing page heading and all three tiers", async ({ page }) => {
        await page.goto("/marketing/pricing");
        await expect(
            page.getByRole("heading", { name: /simple, transparent pricing/i }),
        ).toBeVisible();
        for (const name of ["Community", "Team", "Enterprise"]) {
            await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
        }
    });

    test("offers contact pricing when monthly amounts have no billing unit", async ({ page }) => {
        await page.goto("/marketing/pricing");
        await expect(page.getByRole("link", { name: "Contact us for pricing" })).toBeVisible();
        const enterprise = page.getByRole("article", { name: "Enterprise" });
        await expect(enterprise.getByText("Custom pricing")).toBeVisible();
        await expect(enterprise.getByRole("link")).toHaveCount(1);
        await expect(enterprise.getByRole("link", { name: "Contact sales" })).toBeVisible();
        await expect(page.getByText(/\$49|\$129|per contributor/i)).toHaveCount(0);
        const community = page.getByRole("article", { name: "Community" });
        await expect(community.getByRole("link", { name: "License" })).toHaveAttribute(
            "href",
            "https://github.com/full-chaos/dev-health-ops/blob/main/LICENSE.md",
        );
        await expect(page.getByText(/forever/i)).toHaveCount(0);
    });

    test("shows comparison table", async ({ page }) => {
        await page.goto("/marketing/pricing");
        await expect(page.getByText("Compare plans")).toBeVisible();
        await expect(
            page.getByRole("heading", { name: /all features at a glance/i }),
        ).toBeVisible();
    });

    test("keeps enlarged plan names readable and scrolling inside the comparison", async ({
        page,
    }) => {
        await page.setViewportSize({ width: 320, height: 844 });
        await page.goto("/marketing/pricing");
        // Isolate the table from the independent mobile header and tier-card layouts.
        await page.addStyleTag({
            content: `
                html { font-size: 200% }
                main { overflow-wrap: anywhere }
                nav, footer, main > section:not(:has(table)) { display: none }
            `,
        });
        await page.evaluate(() => document.fonts.ready);
        const region = page.getByRole("region", { name: "All features at a glance" });
        const enterprise = region.getByRole("columnheader", { name: "Enterprise" });
        await region.evaluate((el) => el.scrollTo(el.scrollWidth, el.scrollHeight));
        // Check the label itself. At enlarged text sizes the cell can be wider than
        // the scroll region even when the entire plan name is visible.
        const bounds = await region.boundingBox();
        expect(bounds).not.toBeNull();
        const label = await enterprise.evaluate((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            const rect = range.getBoundingClientRect();
            return {
                lines: range.getClientRects().length,
                left: rect.left,
                right: rect.right,
                top: rect.top,
                bottom: rect.bottom,
            };
        });
        expect(label.lines).toBe(1);
        expect(label.left).toBeGreaterThanOrEqual(bounds!.x);
        expect(label.right).toBeLessThanOrEqual(bounds!.x + bounds!.width);
        expect(label.top).toBeGreaterThanOrEqual(bounds!.y);
        expect(label.bottom).toBeLessThanOrEqual(bounds!.y + bounds!.height);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    });

    test("separates Community installation from signup and the hosted Team trial", async ({
        page,
    }) => {
        await page.goto("/marketing/pricing");
        const header = page.getByRole("navigation", { name: "", exact: true });
        await expect(
            header.getByRole("link", { name: "Get started", exact: true }),
        ).toHaveAttribute("href", "/auth/signup");
        const community = page.getByRole("article", { name: "Community" });
        await expect(
            community.getByRole("link", { name: "Self-hosting guide", exact: true }),
        ).toHaveAttribute("href", "https://docs.fullchaos.dev/operate/install/");
        await expect(community.locator('a[href^="/auth/signup"]')).toHaveCount(0);
        const team = page.getByRole("article", { name: "Team" });
        await expect(team.getByText("Diagnostic charts", { exact: true })).toBeVisible();
        const startTrial = team.getByRole("link", { name: "Start free trial", exact: true });
        await expect(startTrial).toHaveAttribute("href", "/auth/signup?plan=team&trial=true");
    });

    test("bottom CTA section offers the self-hosting guide and a sales contact", async ({
        page,
    }) => {
        await page.goto("/marketing/pricing");
        const heading = page.getByRole("heading", {
            name: "Ready to put engineering intelligence to work?",
            exact: true,
        });
        const section = page.locator("main section").filter({ has: heading });
        await expect(heading).toBeVisible();
        const guide = section.getByRole("link", { name: "Self-hosting guide", exact: true });
        const sales = section.getByRole("link", { name: "Talk to sales", exact: true });
        await expect(guide).toBeVisible();
        await expect(guide).toHaveAttribute("href", "https://docs.fullchaos.dev/operate/install/");
        await expect(section.locator('a[href^="/auth/signup"]')).toHaveCount(0);
        await expect(sales).toBeVisible();
        await expect(sales).toHaveAttribute("href", "mailto:support@fullchaos.studio");
    });

    test("navigating from landing to pricing works", async ({ page }) => {
        await page.goto("/");
        await page.getByRole("navigation").getByRole("link", { name: "Pricing" }).click();
        await expect(page).toHaveURL(/\/pricing/);
        await expect(
            page.getByRole("heading", { name: /simple, transparent pricing/i }),
        ).toBeVisible();
    });
});

test.describe("public header", () => {
    test("dismisses an open menu on outside click or link selection", async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto("/marketing");
        const nav = page.getByRole("navigation");
        const menu = nav.getByRole("button", { name: "Menu", exact: true });
        await menu.click();
        await expect(menu).toHaveAttribute("aria-expanded", "true");
        await page.getByRole("heading", { level: 1 }).click();
        await expect(menu).toHaveAttribute("aria-expanded", "false");
        await menu.click();
        await nav.getByRole("link", { name: "Pricing" }).click();
        await expect(page).toHaveURL(/\/marketing\/pricing$/u);
        await expect(menu).toHaveAttribute("aria-expanded", "false");
        const table = page.getByRole("table");
        await page.evaluate(() => {
            document.documentElement.style.fontSize = "200%";
        });
        await expect(table).toHaveCSS("overflow-wrap", "normal");
    });

    for (const route of ["/", "/marketing/pricing", "/marketing/vp-engineering"]) {
        test(`fits and supports keyboard navigation on ${route}`, async ({ page }) => {
            await page.goto(route);
            const nav = page.getByRole("navigation");
            const menu = nav.getByRole("button", { name: "Menu", exact: true });
            const signup = nav.getByRole("link", { name: "Get started" });
            const solutions = nav.getByRole("link", { name: "Solutions" });
            await expect(signup).toBeVisible();
            await page.evaluate(() => document.fonts.ready);
            for (const width of [320, 375, 390, 430, 1280]) {
                await page.setViewportSize({ width, height: 844 });
                expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
                await expect(signup).toBeInViewport({ ratio: 1 });
                if (width === 1280) {
                    await expect(menu).toBeHidden();
                    await expect(solutions).toBeVisible();
                    continue;
                }
                await page.evaluate(() => {
                    document.documentElement.style.fontSize = "200%";
                });
                expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
                await expect(menu).toBeInViewport({ ratio: 1 });
                await expect(signup).toBeInViewport({ ratio: 1 });
                await page.evaluate(() => {
                    document.documentElement.style.fontSize = "";
                });
                await expect(menu).toBeInViewport({ ratio: 1 });
                await expect(solutions).toBeHidden();
                await menu.press("Enter");
                await expect(solutions).toBeVisible();
                await expect(nav.getByRole("link", { name: "Pricing" })).toBeVisible();
                await expect(nav.getByRole("link", { name: "Sign In" })).toBeVisible();
                await page.keyboard.press("Tab");
                await expect(solutions).toBeFocused();
                await page.keyboard.press("Escape");
                await expect(menu).toBeFocused();
                await expect(solutions).toBeHidden();
            }
        });
    }
});
