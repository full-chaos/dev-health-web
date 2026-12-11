import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

import { findForbiddenDisables } from "../../eslint-plugin-design-lint/disable-directives.mjs";

describe("findForbiddenDisables", () => {
    const forbidden = [
        "// eslint-disable-next-line design-lint/no-raw-palette-class\nexport const a = 1;",
        "// eslint-disable-next-line\nexport const a = 1;",
        'export const a = "x"; // eslint-disable-line design-lint/no-raw-palette-class',
        "/* eslint-disable */\nexport const a = 1;",
        "/* eslint-disable design-lint/no-raw-palette-class */\nexport const a = 1;",
        "// eslint-disable-next-line react-hooks/exhaustive-deps, design-lint/no-raw-palette-class -- r\nexport const a = 1;",
        "// eslint-disable-next-line -- reason only, no rule\nexport const a = 1;",
        "/* eslint-disable-next-line design-lint/no-orange-text */\nexport const a = 1;",
    ];
    it.each(forbidden)("flags %j", (code) => {
        expect(findForbiddenDisables(code)).toHaveLength(1);
    });

    const allowed = [
        "// eslint-disable-next-line react-hooks/exhaustive-deps -- reason\nexport const a = 1;",
        "/* eslint-disable @typescript-eslint/no-namespace */\nexport const a = 1;",
        "// eslint-disable-next-line @typescript-eslint/no-require-imports\nexport const a = 1;",
        "// design-lint-disable-next-line no-raw-palette-class -- reason\nexport const a = 1;",
        "// eslint-disabled is not a directive\nexport const a = 1;",
    ];
    it.each(allowed)("accepts %j", (code) => {
        expect(findForbiddenDisables(code)).toEqual([]);
    });

    it("reports the line of each hit", () => {
        expect(findForbiddenDisables("a\n\n// eslint-disable-next-line\nb")).toEqual([
            expect.objectContaining({ line: 3 }),
        ]);
    });
});

const SRC = join(process.cwd(), "src");

function walk(dir, out = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name === "__tests__" || entry.name === "__generated__") continue;
            walk(full, out);
        } else if (/\.(ts|tsx)$/u.test(entry.name) && !/\.(test|stories)\./u.test(entry.name)) {
            out.push(full);
        }
    }
    return out;
}

describe("src design-lint disable guard", () => {
    it("no eslint-disable directive names a design-lint rule or names no rule", () => {
        const hits = walk(SRC).flatMap((file) =>
            findForbiddenDisables(readFileSync(file, "utf8")).map(
                ({ line, text }) => `${relative(SRC, file)}:${line}: ${text}`,
            ),
        );
        expect(hits).toEqual([]);
    });
});
