import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = (p: string) => readFileSync(join(process.cwd(), "src", p), "utf8");

describe("org admin class mappings", () => {
    it("provider logos keep their brand marks and carry no status token", () => {
        const s = src("app/(app)/org/admin/integrations/page.tsx");
        const logos = s.match(/<svg[^>]*fill-current[^>]*>/gu) ?? [];
        expect(logos.length).toBeGreaterThanOrEqual(5);
        for (const logo of logos) {
            expect(logo).not.toMatch(/text-\(--(?:positive|negative|caution|info)\)/u);
        }
    });
    it("the delete organization button is the shared danger variant", () => {
        // CHAOS-8254: the Delete Organization button is the shared danger (outline) variant, not a page
        // class that loses to the variant's text colour.
        expect(src("components/admin/settings/DangerZone.tsx")).toContain('variant="danger"');
    });
    it("the settings danger section has no dark: palette variants", () => {
        expect(src("components/settings/SettingsSection.tsx")).not.toMatch(/dark:/u);
    });
});
