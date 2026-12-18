import { expect, test } from "@playwright/test";

test.describe("Context Fabric marketing pages", () => {
    test("connects a public delivery question to the sample before agent setup", async ({
        page,
    }) => {
        await page.goto("/marketing/context-fabric");

        await expect(
            page.getByRole("heading", {
                name: /what changed after the ticket was filed/i,
            }),
        ).toBeVisible();
        await expect(
            page.getByRole("heading", {
                name: /understand the engineering ecosystem around the work/i,
            }),
        ).toBeVisible();
        await expect(page.getByRole("heading", { name: "Who", exact: true })).toBeVisible();
        await expect(page.getByRole("heading", { name: "What", exact: true })).toBeVisible();
        await expect(page.getByRole("heading", { name: "Why", exact: true })).toBeVisible();
        await expect(page.getByRole("heading", { name: "How", exact: true })).toBeVisible();
        const preview = page.getByRole("region", { name: "Checkout · Synthetic data" });
        for (const fact of [
            "SHOP-42",
            "In Progress",
            "Pull request #318",
            "Build 87",
            "Rollout record missing",
        ]) {
            await expect(preview).toContainText(fact);
        }
        await expect(page.getByRole("main")).not.toContainText(/ask dev|sidecar/i);
        const example = page.getByRole("link", { name: "See Context Fabric in action" }).first();
        await expect(example).toHaveAttribute(
            "href",
            "/marketing/context-fabric/use-cases#investigation",
        );
        await example.click();
        await expect(page.locator("#investigation")).toBeInViewport();
    });

    for (const route of ["/marketing/context-fabric", "/marketing/context-fabric/use-cases"]) {
        test(`separates hosted and self-hosted agent setup on ${route}`, async ({ page }) => {
            await page.goto(route);
            const main = page.getByRole("main");
            await expect(main).not.toContainText(/ask dev|sidecar/i);
            await expect(
                main.getByRole("link", { name: "Connect your agent via MCP" }),
            ).toHaveAttribute("href", "https://github.com/full-chaos/context-fabric-agents");
            await expect(
                main.getByRole("link", { name: "Self-hosted agent setup" }),
            ).toHaveAttribute(
                "href",
                "https://github.com/full-chaos/context-fabric-agents/blob/main/docs/self-hosted.md",
            );
        });
    }

    test.describe("signed-out investigation", () => {
        test.use({ storageState: { cookies: [], origins: [] } });

        test("reflows evidence cards at double text size", async ({ page }) => {
            await page.setViewportSize({ width: 1280, height: 844 });
            await page.goto("/marketing/context-fabric/use-cases");
            await page.evaluate(() => document.fonts.ready);
            const list = page.getByRole("list").filter({ hasText: "Named subjects stay bound" });
            await expect(list.getByRole("listitem")).toHaveCount(4);
            for (const size of [100, 200]) {
                await page.evaluate((percent) => {
                    document.documentElement.style.fontSize = percent + "%";
                }, size);
                const layout = await list.evaluate((node) => ({
                    columns: getComputedStyle(node).gridTemplateColumns.split(" ").length,
                    overflow: [document.documentElement, node, ...node.children]
                        .filter((element) => element.scrollWidth > element.clientWidth)
                        .map((element) => element.tagName),
                }));
                expect(layout.overflow).toEqual([]);
                if (size === 100) expect(layout.columns).toBe(2);
            }
        });

        test("keeps evidence and rollout controls inside narrow screens at double text size", async ({
            page,
        }) => {
            await page.goto("/marketing/context-fabric/use-cases");
            await page.evaluate(() => {
                document.documentElement.style.fontSize = "200%";
                return document.fonts.ready;
            });
            const panel = page.getByRole("region", { name: "Checkout investigation" });
            for (const width of [320, 375, 390]) {
                await page.setViewportSize({ width, height: 844 });
                const overflow = await panel.evaluate((node) =>
                    [node, ...node.querySelectorAll("div, dl, dd, fieldset, label")]
                        .filter(
                            (el) =>
                                el.scrollWidth > el.clientWidth ||
                                el.getBoundingClientRect().right > window.innerWidth,
                        )
                        .map((el) => el.tagName),
                );
                expect(overflow).toEqual([]);
            }
        });

        test("distinguishes deployment from pilot access with the keyboard", async ({ page }) => {
            await page.goto("/marketing/context-fabric/use-cases#investigation");
            const sample = page.locator("#investigation");
            await expect(sample.getByText(/sample investigation · synthetic data/i)).toBeVisible();
            const facts = sample.getByRole("definition");
            for (const value of [
                "In Progress",
                "Linked to SHOP-42",
                "Passed",
                "Deployed",
                "Pilot group",
            ]) {
                await expect(facts.filter({ hasText: value })).toBeVisible();
            }
            const answer = sample.getByRole("status");
            await expect(answer.getByText("Illustrative AI answer · Synthetic data")).toBeVisible();
            await expect(answer).toContainText("Evidence suggests pilot access");
            const confirmed = sample.getByRole("radio", { name: "Rollout recorded" });
            await confirmed.focus();
            await confirmed.press("ArrowRight");
            const missing = sample.getByRole("radio", { name: "Rollout missing" });
            await expect(missing).toBeChecked();
            await expect(facts.filter({ hasText: "No rollout record" })).toBeVisible();
            await expect(answer).toContainText("Availability remains unconfirmed");
            await expect(answer).toContainText("Check the rollout");
            await expect(answer.getByText("Illustrative AI answer · Synthetic data")).toBeVisible();
            await expect(answer).not.toContainText("Evidence suggests pilot access");
            await expect(facts.filter({ hasText: "Pilot group" })).toHaveCount(0);
            await expect(facts.filter({ hasText: "In Progress" })).toBeVisible();
            await expect(facts.filter({ hasText: "Deployed" })).toBeVisible();
            await missing.press("ArrowLeft");
            await expect(confirmed).toBeChecked();
            await expect(answer).toContainText("Evidence suggests pilot access");
            for (const slug of [
                "vp-engineering",
                "platform-devex",
                "engineering-manager",
                "cto-architecture",
                "pricing",
            ]) {
                await expect(sample.locator(`a[href="/marketing/${slug}"]`)).toBeVisible();
            }
        });
    });

    test("keeps the public use cases focused on agents and evidence", async ({ page }) => {
        await page.goto("/marketing/context-fabric/use-cases");
        await expect(
            page.getByRole("heading", { name: /the ticket says “in progress.” did it ship/i }),
        ).toBeVisible();
        await expect(
            page.getByRole("heading", {
                name: /know what is complete, blocked, ready, or still uncertain/i,
            }),
        ).toHaveCount(0);
        await expect(
            page.getByRole("heading", {
                name: /find teams that may need attention without ranking people/i,
            }),
        ).toHaveCount(0);
        await expect(
            page.getByRole("heading", {
                name: /prioritize evidence-backed gaps across the delivery system/i,
            }),
        ).toHaveCount(0);
        await expect(page.getByText("Ask Dev")).toHaveCount(0);
        await expect(
            page.getByRole("heading", {
                name: /bring the surrounding context to the agent before it works/i,
            }),
        ).toBeVisible();
    });

    test("exposes the landing page from the marketing hub and footer", async ({ page }) => {
        await page.goto("/marketing");

        const hubLink = page.getByRole("link", { name: /context fabric/i }).first();
        await expect(hubLink).toHaveAttribute("href", "/marketing/context-fabric");

        const footerLink = page.locator("footer").getByRole("link", { name: "Context Fabric" });
        await expect(footerLink).toHaveAttribute("href", "/marketing/context-fabric");
    });

    test("keeps public calls to action on supported destinations", async ({ page }) => {
        await page.goto("/marketing/context-fabric/use-cases");

        const signup = page
            .getByRole("main")
            .locator("#investigation")
            .getByRole("link", { name: "Get started", exact: true });
        await expect(signup).toBeVisible();
        await expect(signup).toHaveAttribute("href", "/auth/signup");
        await expect(
            page.getByRole("link", { name: "See Context Fabric in action" }),
        ).toHaveAttribute("href", "#investigation");
        await expect(page.getByRole("link", { name: "Context Fabric overview" })).toHaveAttribute(
            "href",
            "/marketing/context-fabric",
        );
    });
});
