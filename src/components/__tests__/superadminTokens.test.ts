import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = (p: string) => readFileSync(join(process.cwd(), "src", p), "utf8");

describe("superadmin class mappings", () => {
    it("the overview stats and the org members error use theme tokens", () => {
        const page = src("app/(app)/superadmin/page.tsx");
        expect(page).toContain("text-(--positive)");
    });
});
