import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// CHAOS ticket 1.6: orange TEXT on selection states and eyebrows uses `--accent-text`
// (darker in light, so it reads on cards and tints). The scan for `text-(--accent)` in source
// is the ESLint rule `design-lint/no-orange-text`; this cell pins the CSS mapping.
describe("accent text usage", () => {
    it("ships the Tailwind mapping for the token", () => {
        const css = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8");
        expect(css).toContain("--color-accent-text: var(--accent-text);");
    });
});
