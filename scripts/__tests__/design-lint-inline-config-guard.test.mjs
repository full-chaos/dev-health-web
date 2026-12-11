import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { createGuardEslint, lintForDesignHits } from "./design-lint-guard-helpers.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const PROBE = `${root}/src/components/auth/__probe__.tsx`;
const BUDGET_MS = 120_000;

const HIT = 'export const a = "bg-red-500";';
export const BYPASS_FORMS = [
    ["inline config off, string", `/* eslint design-lint/no-raw-palette-class: "off" */\n${HIT}`],
    ["inline config off, number", `/* eslint design-lint/no-raw-palette-class: 0 */\n${HIT}`],
    ["disable-next-line with 3 dashes", `// eslint-disable-next-line --- reason\n${HIT}`],
    ["block disable with 4 dashes", `/* eslint-disable ---- reason */\n${HIT}`],
    ["quoted rule name", `// eslint-disable-next-line "design-lint/no-raw-palette-class"\n${HIT}`],
    ["comment ended by U+2028", `// eslint-disable-next-line\u{2028}${HIT}`],
];

describe("lintForDesignHits ignores inline config", () => {
    const eslint = createGuardEslint(root);

    it.each(BYPASS_FORMS)(
        "%s: the guard still reports the hit",
        async (_name, text) => {
            const hits = await lintForDesignHits(eslint, [{ filePath: PROBE, text }]);
            expect(hits.length).toBeGreaterThanOrEqual(1);
        },
        BUDGET_MS,
    );

    it(
        "a design-lint-disable-next-line with a reason still suppresses",
        async () => {
            const text = `// design-lint-disable-next-line no-raw-palette-class -- synthetic reason\n${HIT}`;
            expect(await lintForDesignHits(eslint, [{ filePath: PROBE, text }])).toEqual([]);
        },
        BUDGET_MS,
    );
});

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

describe("src design-lint guard", () => {
    it(
        "no design-lint report is hidden by inline config in the rule's file set",
        async () => {
            const files = walk(join(root, "src")).map((filePath) => ({ filePath }));
            const hits = await lintForDesignHits(createGuardEslint(root), files);
            expect(hits.map((h) => `${relative(root, h.file)}:${h.line} ${h.ruleId}`)).toEqual([]);
        },
        BUDGET_MS * 4,
    );
});
