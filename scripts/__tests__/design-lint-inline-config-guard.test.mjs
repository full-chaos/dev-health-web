import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { createGuardEslint, lintForDesignHits } from "./design-lint-guard-helpers.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const PROBE = `${root}/src/components/auth/__probe__.tsx`;
const BUDGET_MS = 120_000;

export const S3_FORM = [
    "no-colour-literal inline config off",
    `${root}/src/components/charts/chartConventions.ts`,
    '/* eslint design-lint/no-colour-literal: "off" */\nexport const a = "#a1b2c3";',
];

const HIT = 'export const a = "bg-red-500";';
export const BYPASS_FORMS = [
    ["inline config off, string", `/* eslint design-lint/no-raw-palette-class: "off" */\n${HIT}`],
    ["inline config off, number", `/* eslint design-lint/no-raw-palette-class: 0 */\n${HIT}`],
    ["disable-next-line with 3 dashes", `// eslint-disable-next-line --- reason\n${HIT}`],
    ["block disable with 4 dashes", `/* eslint-disable ---- reason */\n${HIT}`],
    ["quoted rule name", `// eslint-disable-next-line "design-lint/no-raw-palette-class"\n${HIT}`],
    ["comment ended by U+2028", `// eslint-disable-next-line\u{2028}${HIT}`],
];

export const S2_FORMS = [
    [
        "no-orange-text inline config off",
        '/* eslint design-lint/no-orange-text: "off" */\nexport const a = "text-(--accent)";',
    ],
    [
        "no-faded-muted-text inline config off",
        '/* eslint design-lint/no-faded-muted-text: "off" */\nexport const a = "text-(--ink-muted)/60";',
    ],
    [
        "no-orange-focus inline config off",
        '/* eslint design-lint/no-orange-focus: "off" */\nexport const a = "focus:ring-(--accent)";',
    ],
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
        "no-colour-literal: the guard still reports the hit",
        async () => {
            const hits = await lintForDesignHits(eslint, [
                { filePath: S3_FORM[1], text: S3_FORM[2] },
            ]);
            expect(hits.length).toBeGreaterThanOrEqual(1);
        },
        BUDGET_MS,
    );

    it.each(S2_FORMS)(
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
            walk(full, out);
        } else if (/\.(ts|tsx)$/u.test(entry.name) && !/\.test\./u.test(entry.name)) {
            out.push(full);
        }
    }
    return out;
}

describe("src design-lint guard", () => {
    it(
        "no design-lint report is hidden by inline config in any src file",
        async () => {
            const files = walk(join(root, "src")).map((filePath) => ({ filePath }));
            const hits = await lintForDesignHits(createGuardEslint(root), files);
            expect(hits.map((h) => `${relative(root, h.file)}:${h.line} ${h.ruleId}`)).toEqual([]);
        },
        BUDGET_MS * 4,
    );
});

describe("guard walk covers every file a design-lint rule applies to", () => {
    it(
        "every src .ts/.tsx file with a design-lint rule on is in the guard walk",
        async () => {
            const inWalk = new Set(walk(join(root, "src")));
            const eslint = new ESLint({ cwd: root });
            const missed = [];
            for (const file of walkAll(join(root, "src"))) {
                const config = await eslint.calculateConfigForFile(file);
                const on = Object.entries(config?.rules ?? {}).some(
                    ([name, entry]) => name.startsWith("design-lint/") && entry?.[0] !== 0,
                );
                if (on && !inWalk.has(file)) missed.push(relative(root, file));
            }
            expect(missed).toEqual([]);
        },
        BUDGET_MS * 4,
    );
});

function walkAll(dir, out = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walkAll(full, out);
        else if (/\.(ts|tsx)$/u.test(entry.name)) out.push(full);
    }
    return out;
}
