import { expect, test } from "@playwright/test";

// Independent inventory so a missing page cannot also disappear from the checks.
const origin = "https://www.fullchaos.dev";
const topics = {
    "/": /delays/i,
    "/marketing": /capacity/i,
    "/marketing/context-fabric": /Context Fabric/i,
    "/marketing/context-fabric/use-cases": /checkout/i,
    "/marketing/vp-engineering": /backlog/i,
    "/marketing/platform-devex": /build duration/i,
    "/marketing/engineering-manager": /queue/i,
    "/marketing/cto-architecture": /complexity/i,
    "/marketing/pricing": /plans/i,
    "/marketing/about": /ranking/i,
    "/marketing/security": /credentials/i,
    "/marketing/privacy": /information/i,
    "/marketing/terms": /terms/i,
};
const paths = Object.keys(topics);

test.use({
    storageState: { cookies: [], origins: [] },
    userAgent: "Twitterbot/1.0",
    javaScriptEnabled: false,
});

test("sitemap contains each public canonical URL once without invented dates", async ({
    request,
}) => {
    const response = await request.get("/sitemap.xml");
    expect(response.status()).toBe(200);
    const xml = await response.text();
    const urls = Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g), (match) => match[1]);
    expect(urls.sort()).toEqual(
        paths.map((path) => (path === "/" ? origin : origin + path)).sort(),
    );
    expect(xml).not.toContain("<lastmod>");
});

test("social image is public and matches the preview dimensions", async ({ request }) => {
    const response = await request.get("/opengraph-image.png", { maxRedirects: 0 });
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("image/png");
    const png = await response.body();
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
});

for (const [path, topic] of Object.entries(topics)) {
    test("signed-out preview for " + path, async ({ page }) => {
        const response = await page.goto(path);
        expect(response?.status()).toBe(200);
        const head = page.locator("head");
        const title = await page.title();
        expect(title).toMatch(/^.+ \| Full Chaos Dev Health$/);
        expect(title.match(/Full Chaos Dev Health/g)).toHaveLength(1);
        const description = await head.locator('meta[name="description"]').getAttribute("content");
        expect(description).toMatch(topic);
        const canonical = path === "/" ? origin : origin + path;
        expect(description).not.toMatch(/buyer.aligned|product surfaces/i);
        await expect(head.locator('link[rel="canonical"]')).toHaveAttribute("href", canonical);
        await expect(head.locator('meta[property="og:url"]')).toHaveAttribute("content", canonical);
        for (const [attr, prefix] of [
            ["property", "og"],
            ["name", "twitter"],
        ]) {
            const field = (key: string) => head.locator(`meta[${attr}="${prefix}:${key}"]`);
            await expect(field("title")).toHaveAttribute("content", title);
            await expect(field("description")).toHaveAttribute("content", description ?? "");
            await expect(field("image")).toHaveAttribute(
                "content",
                origin + "/opengraph-image.png",
            );
        }
    });
}
