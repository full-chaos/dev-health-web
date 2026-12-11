import { ESLint, RuleTester } from "eslint";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

import plugin from "../../eslint-plugin-design-lint/index.mjs";

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const rule = plugin.rules["no-raw-palette-class"];

const tester = new RuleTester({
    languageOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
        parserOptions: { ecmaFeatures: { jsx: true } },
    },
});

const msg = [{ messageId: "rawPalette" }];
const DISABLE = "// design-lint-disable-next-line no-raw-palette-class -- synthetic reason";

tester.run("no-raw-palette-class", rule, {
    valid: [
        { code: "export const a = text-red-500;" },
        { code: "// bg-red-500 is gone from this file\nexport const x = 1;" },
        { code: "/* text-blue-600 */\nexport const x = 1;" },
        { code: 'export const a = <div className="bg-(--negative) text-(--ink)" />;' },
        { code: 'export const a = "text-redact-500 bg-red-5 border-red-1000";' },
        { code: `export const a = "bg-redish-500";` },
        { code: `${DISABLE}\nexport const a = "bg-red-500";` },
    ],
    invalid: [
        {
            code: '// design-lint-disable-next-line no-raw-palette-class -- synthetic reason\nexport const a = "bg-red-500 text-blue-600";',
            errors: [{ messageId: "rawPalette", line: 2, column: 30, endLine: 2, endColumn: 43 }],
        },
        { code: 'export const a = <div className="bg-red-500" />;', errors: msg },
        { code: 'export const a = cn("p-2", "text-blue-600");', errors: msg },
        { code: 'export const a = clsx({ x: true }, "border-green-200");', errors: msg },
        { code: "export const a = `p-2 bg-amber-100 ${size}`;", errors: msg },
        { code: "export const a = `p-2 ${size} ring-pink-300`;", errors: msg },
        {
            code: 'export const TONE = { warn: "text-orange-700", ok: "text-lime-600" };',
            errors: [msg[0], msg[0]],
        },
        { code: 'export const a = { cls: "fill-sky-400" };', errors: msg },
        { code: 'export const a = "p-2 " + "stroke-zinc-300";', errors: msg },
        {
            code: 'export const a = <div className="hover:bg-slate-100 dark:text-gray-200" />;',
            errors: [msg[0], msg[0]],
        },
        { code: 'export const a = <div className="bg-red-500/50" />;', errors: msg },
        { code: "export const a = /bg-teal-500/u;", errors: msg },
        { code: "export const a = <p>use bg-rose-600 here</p>;", errors: msg },
        {
            code: 'const a = "p-2";\nexport const b = <div className="x bg-red-500" />;',
            errors: [{ messageId: "rawPalette", line: 2, column: 36, endLine: 2, endColumn: 46 }],
        },
        {
            code: `${DISABLE}\nexport const a = "p-2";`,
            errors: [{ messageId: "staleDisable", line: 1 }],
        },
        {
            code: 'export const s = "design-lint-disable-next-line no-raw-palette-class -- x";\nexport const a = "bg-red-500";',
            errors: [{ messageId: "rawPalette", line: 2 }],
        },
        {
            code: "export const a = `design-lint-disable-next-line no-raw-palette-class -- x\nbg-red-500`;",
            errors: [{ messageId: "rawPalette", line: 2 }],
        },
        {
            code: `${DISABLE}\nexport const a = "p-2";\nexport const b = "bg-red-500";`,
            errors: [
                { messageId: "staleDisable", line: 1 },
                { messageId: "rawPalette", line: 3 },
            ],
        },
    ],
});

const root = fileURLToPath(new URL("../..", import.meta.url));
const CONFIG_BUDGET_MS = 120_000;

describe("eslint.config.mjs enables no-raw-palette-class", () => {
    const severity = async (rel) => {
        const eslint = new ESLint({ cwd: root });
        const config = await eslint.calculateConfigForFile(`${root}/${rel}`);
        return config?.rules?.["design-lint/no-raw-palette-class"]?.[0];
    };

    it(
        "is an error for a src .tsx file",
        async () => {
            expect(await severity("src/components/__probe__.tsx")).toBe(2);
        },
        CONFIG_BUDGET_MS,
    );

    it(
        "is off for a src test file and a __generated__ file",
        async () => {
            expect(await severity("src/components/__probe__.test.ts")).toBeUndefined();
            expect(await severity("src/lib/graphql/__generated__/__probe__.ts")).toBeUndefined();
        },
        CONFIG_BUDGET_MS,
    );
});
