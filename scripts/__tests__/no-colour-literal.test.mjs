import { ESLint, RuleTester } from "eslint";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

import plugin from "../../eslint-plugin-design-lint/index.mjs";

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
    languageOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
        parserOptions: { ecmaFeatures: { jsx: true } },
    },
});

const found = [{ messageId: "found" }];
const DISABLE = "// design-lint-disable-next-line no-colour-literal -- synthetic reason";

// The first 3 invalid/valid strings of the former chartColorLiterals self-test, one to one.
tester.run("no-colour-literal", plugin.rules["no-colour-literal"], {
    valid: [
        { code: "export const c = [\n// see rgb(\n0,\n];" },
        { code: "export const c = [\n/* see rgb(\n0 */\n1,\n];" },
        { code: "export const c = rgba(r, g, b, a);" },
        { code: "export const c = `rgba(${red}, ${green}, ${blue}, ${a})`;" },
        { code: "// issue #123 and #ffffff in a comment only\nexport const c = 1;" },
        { code: "/* rgba(1, 2, 3, 0.5) */\nexport const c = 1;" },
        { code: 'export const c = "#12 #xyz #123456789";' },
        { code: 'export const c = "rgb(var(--x)) rgba(var(--y), 0.5)";' },
        { code: `${DISABLE}\nexport const c = "#a1b2c3";` },
    ],
    invalid: [
        { code: "export const c = rgba(34, 197, 94, 0.12);", errors: found },
        { code: "export const c = rgb(255, 0, 0);", errors: found },
        { code: "export class A { #fade = 1; }", errors: found },
        { code: 'const c = "#ef4444";', errors: found },
        { code: 'const c = "rgba(34, 197, 94, 0.12)";', errors: found },
        { code: 'export const a = <div className="bg-[#ff0000]" />;', errors: found },
        { code: 'export const a = <div style={{ color: "#fff" }} />;', errors: found },
        {
            code: 'export const C = { warn: "#abcd", ok: "#a1b2c3d4" };',
            errors: [found[0], found[0]],
        },
        { code: "export const a = `${x} #a1b2c3`;", errors: found },
        { code: 'export const a = "rgb(  12, 3, 4)";', errors: found },
        { code: 'export const a = "rgba(0,0,0,.5)";', errors: found },
        { code: "export const a = /#fff/u;", errors: found },
        { code: "export const a = <p>use #a1b2c3 here</p>;", errors: found },
        {
            code: `${DISABLE}\nexport const a = "#fff #000000";`,
            errors: [{ messageId: "found", line: 2, column: 24, endLine: 2, endColumn: 31 }],
        },
        {
            code: `${DISABLE}\nexport const a = "p-2";`,
            errors: [{ messageId: "staleDisable", line: 1 }],
        },
        {
            code: 'export const s = "design-lint-disable-next-line no-colour-literal -- x";\nexport const a = "#fff";',
            errors: [{ messageId: "found", line: 2 }],
        },
    ],
});

const root = fileURLToPath(new URL("../..", import.meta.url));
const MODULES = [
    "src/components/security/TrendChart.tsx",
    "src/components/security/SeverityStackedBar.tsx",
    "src/components/charts/WorkGraphExplorer.tsx",
    "src/components/charts/QuadrantChart.tsx",
    "src/components/charts/QuadrantPanel.tsx",
    "src/components/charts/HeatmapChart.tsx",
    "src/components/charts/TransitionHeatmapChart.tsx",
    "src/components/charts/HeatmapScaleLegend.tsx",
    "src/lib/heatmapRamp.ts",
    "src/components/charts/chartConventions.ts",
    "src/lib/chartTransforms.ts",
    "src/lib/chartUtils.ts",
    "src/lib/quadrantZones.ts",
];
const BUDGET_MS = 120_000;

describe("eslint.config.mjs enables no-colour-literal for the 13 chart modules only", () => {
    const severity = async (rel) => {
        const eslint = new ESLint({ cwd: root });
        const config = await eslint.calculateConfigForFile(`${root}/${rel}`);
        return config?.rules?.["design-lint/no-colour-literal"]?.[0];
    };

    it.each(MODULES)(
        "%s is an error",
        async (rel) => {
            expect(await severity(rel)).toBe(2);
        },
        BUDGET_MS,
    );

    it(
        "is off for chartTheme.ts, other src files and test files",
        async () => {
            expect(await severity("src/components/charts/chartTheme.ts")).toBeUndefined();
            expect(await severity("src/components/auth/LoginForm.tsx")).toBeUndefined();
            expect(await severity("src/lib/chartUtils.test.ts")).toBeUndefined();
        },
        BUDGET_MS,
    );
});

describe("the 13 chart module paths", () => {
    it.each(MODULES)("%s exists", (rel) => {
        expect(existsSync(`${root}/${rel}`)).toBe(true);
    });

    it(
        "the no-colour-literal block of the loaded eslint.config.mjs lists exactly these paths",
        async () => {
            const { default: config } = await import("../../eslint.config.mjs");
            const blocks = config.filter((block) => block.rules?.["design-lint/no-colour-literal"]);
            expect(blocks).toHaveLength(1);
            expect([...blocks[0].files].sort()).toEqual([...MODULES].sort());
        },
        BUDGET_MS,
    );
});
