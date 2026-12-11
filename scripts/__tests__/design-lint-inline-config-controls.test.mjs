import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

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

// Control: with inline config ON, each form hides the real palette hit. This is why the guard
// runs ESLint with allowInlineConfig false.
describe("ESLint inline config can hide the palette rule", () => {
    const eslint = new ESLint({
        cwd: root,
        ruleFilter: ({ ruleId }) => ruleId.startsWith("design-lint/"),
    });
    const hits = async (text) => {
        const [result] = await eslint.lintText(text, { filePath: PROBE });
        return result.messages.filter((m) => m.ruleId?.startsWith("design-lint/"));
    };

    it(
        "reports the bare hit",
        async () => {
            expect(await hits(HIT)).toHaveLength(1);
        },
        BUDGET_MS,
    );

    it(
        "no-colour-literal: 0 messages with inline config on",
        async () => {
            const [result] = await eslint.lintText(S3_FORM[2], { filePath: S3_FORM[1] });
            expect(result.messages.filter((m) => m.ruleId?.startsWith("design-lint/"))).toEqual([]);
        },
        BUDGET_MS,
    );

    it.each(S2_FORMS)(
        "%s: 0 messages with inline config on",
        async (_name, text) => {
            expect(await hits(text)).toEqual([]);
        },
        BUDGET_MS,
    );

    it.each(BYPASS_FORMS)(
        "%s: 0 messages with inline config on",
        async (_name, text) => {
            expect(await hits(text)).toEqual([]);
        },
        BUDGET_MS,
    );
});
