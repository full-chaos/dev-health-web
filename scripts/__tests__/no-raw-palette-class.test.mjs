import { RuleTester } from "eslint";
import { afterAll, describe, it } from "vitest";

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
        { code: "// bg-red-500 is gone from this file\nexport const x = 1;" },
        { code: "/* text-blue-600 */\nexport const x = 1;" },
        { code: 'export const a = <div className="bg-(--negative) text-(--ink)" />;' },
        { code: 'export const a = "text-redact-500 bg-red-5 border-red-1000";' },
        { code: `export const a = "bg-redish-500";` },
        { code: `${DISABLE}\nexport const a = "bg-red-500";` },
    ],
    invalid: [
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
            code: `${DISABLE}\nexport const a = "p-2";\nexport const b = "bg-red-500";`,
            errors: [
                { messageId: "staleDisable", line: 1 },
                { messageId: "rawPalette", line: 3 },
            ],
        },
    ],
});
