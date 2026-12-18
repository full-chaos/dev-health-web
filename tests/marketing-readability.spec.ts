import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

for (const path of ["/", "/marketing/context-fabric", "/marketing/context-fabric/use-cases"]) {
    test(`public labels, contrast and text reflow on ${path}`, async ({ page }) => {
        await page.goto(path);
        await expect(page.locator("main h1")).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await page.evaluate(readFileSync(require.resolve("axe-core/axe.min.js"), "utf8"));
        const violations = await page.evaluate(async () => {
            const axe = (window as unknown as { axe: typeof import("axe-core") }).axe;
            const result = await axe.run(document, {
                runOnly: {
                    type: "rule",
                    values: ["color-contrast", "label-content-name-mismatch"],
                },
            });
            return result.violations.map(({ id, nodes }) => ({
                id,
                targets: nodes.map((n) => n.target),
            }));
        });
        expect.soft(violations).toEqual([]);
        await expect(
            page.getByRole("link", { name: "Full Chaos Dev Health home", exact: true }),
        ).toHaveAttribute("href", "/");
        for (const width of [1280, 390, 320]) {
            await page.setViewportSize({ width, height: 900 });
            const spills = await page.evaluate(async () => {
                document.documentElement.style.fontSize = "200%";
                await document.fonts.ready;
                const elements = document.querySelectorAll<HTMLElement>(
                    "main :is(h1,h2,h3,p,li), main div:has(> a), footer li",
                );
                return Array.from(elements)
                    .filter((el) => el.scrollWidth > el.clientWidth + 1)
                    .map((el) => el.innerText.slice(0, 50));
            });
            expect.soft(spills, `Text wider than its container at ${width}`).toEqual([]);
        }
    });
}

test("expanded VP examples fit at double text size", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 960 });
    await page.goto("/marketing/vp-engineering");
    await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
        return document.fonts.ready;
    });
    const summaries = page.locator("main details summary");
    await expect(summaries).toHaveCount(5);
    for (const summary of await summaries.all()) await summary.click();
    const examples = page.locator("main details[open] p");
    await expect(examples).toHaveCount(5);
    expect(
        await examples.evaluateAll((nodes) =>
            nodes.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent),
        ),
    ).toEqual([]);
});
