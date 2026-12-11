import { RuleTester } from "eslint";
import { afterAll, describe, it } from "vitest";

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
const stale = (line) => [{ messageId: "staleDisable", line }];
const disable = (rule) => `// design-lint-disable-next-line ${rule} -- synthetic reason`;
const str = (s) => `export const a = ${JSON.stringify(s)};`;

// 13 no-orange-focus cells (8 invalid, 5 valid) carry the strings of the former focusRingColour self-test.
tester.run("no-orange-focus", plugin.rules["no-orange-focus"], {
    valid: [
        { code: "focus:ring-(--accent);" },
        { code: str("focus:ring-(--accent-2)") },
        { code: str("focus-visible:ring-(--accent-2)/60") },
        { code: str("focus:border-(--accent-positive)") },
        { code: str("hover:border-(--accent)") },
        { code: str("focus:ring-[var(--accent-2)]") },
        { code: "// focus:ring-(--accent) in a comment only\nexport const a = 1;" },
        { code: "export const a = <p>focus:ring-(--accent)</p>;" },
        { code: `${disable("no-orange-focus")}\nexport const a = "focus:ring-(--accent)";` },
    ],
    invalid: [
        {
            code: '// design-lint-disable-next-line no-orange-focus -- synthetic reason\nexport const a = "focus:ring-(--accent) focus:border-(--accent)";',
            errors: [{ messageId: "found", line: 2, column: 41, endLine: 2, endColumn: 64 }],
        },
        {
            code: 'export const s = "design-lint-disable-next-line no-orange-focus -- x";\nexport const a = "focus:ring-(--accent)";',
            errors: [{ messageId: "found", line: 2 }],
        },
        {
            code: "export const a = `design-lint-disable-next-line no-orange-focus -- x\nfocus:ring-(--accent)`;",
            errors: [{ messageId: "found", line: 2 }],
        },
        { code: str('class="focus:ring-(--accent)"'), errors: found },
        { code: str("focus-visible:ring-(--accent)/50"), errors: found },
        { code: str("focus:border-(--accent) x"), errors: found },
        { code: str("focus-visible:outline-(--accent)"), errors: found },
        { code: str('className="x focus:ring-[var(--accent)]"'), errors: found },
        { code: str("focus:border-[var(--accent)]/50"), errors: found },
        { code: str("group-focus-visible:ring-(--accent)"), errors: found },
        { code: str("peer-focus:ring-[var(--accent)]"), errors: found },
        {
            code: 'export const a = <input className="h-4 focus:ring-(--accent)" />;',
            errors: found,
        },
        { code: 'export const a = cn("p-2", "md:focus-within:border-(--accent)");', errors: found },
        { code: "export const a = `p-2 ${x} focus:ring-(--accent)`;", errors: found },
        {
            code: 'export const M = { on: "focus-visible:outline-[var(--accent)]" };',
            errors: found,
        },
        {
            code: `${disable("no-orange-focus")}\nexport const a = "p-2";`,
            errors: stale(1),
        },
    ],
});

tester.run("no-orange-focus message", plugin.rules["no-orange-focus"], {
    valid: [],
    invalid: [
        {
            code: str("focus:ring-(--accent)"),
            errors: [
                {
                    message:
                        "Focus ring or border 'focus:ring-(--accent)' uses the bare --accent token; use --accent-2.",
                    line: 1,
                    column: 19,
                    endLine: 1,
                    endColumn: 40,
                },
            ],
        },
    ],
});

tester.run("no-orange-text", plugin.rules["no-orange-text"], {
    valid: [
        { code: "export const a = text-accent;" },
        { code: str("text-(--accent-text)") },
        { code: str("text-(--accent-2) hover:text-(--accent-2)") },
        { code: str("bg-(--accent) border-(--accent) ring-(--accent)") },
        { code: str("text-accent-text") },
        { code: "// text-(--accent) in a comment only\nexport const a = 1;" },
        { code: `${disable("no-orange-text")}\nexport const a = "text-(--accent)";` },
        {
            code: `export const a = (\n    ${disable("no-orange-text")}\n    <svg className="text-(--accent)" />\n);`,
        },
        {
            code: `export const a = (\n    <div>\n        {/* design-lint-disable-next-line no-orange-text -- synthetic reason */}\n        <span className="text-(--accent)/30" />\n    </div>\n);`,
        },
    ],
    invalid: [
        {
            code: '// design-lint-disable-next-line no-orange-text -- synthetic reason\nexport const a = "text-(--accent) hover:text-(--accent)";',
            errors: [{ messageId: "found", line: 2, column: 35, endLine: 2, endColumn: 56 }],
        },
        {
            code: 'export const s = "design-lint-disable-next-line no-orange-text -- x";\nexport const a = "text-(--accent)";',
            errors: [{ messageId: "found", line: 2 }],
        },
        {
            code: "export const a = `design-lint-disable-next-line no-orange-text -- x\ntext-(--accent)`;",
            errors: [{ messageId: "found", line: 2 }],
        },
        { code: 'export const a = <a className="text-(--accent)" />;', errors: found },
        { code: str("hover:text-(--accent)"), errors: found },
        { code: str("group-hover:text-(--accent)"), errors: found },
        { code: str("focus-visible:text-(--accent)"), errors: found },
        { code: str("md:text-(--accent)"), errors: found },
        { code: str("text-accent"), errors: found },
        { code: str("text-(--accent)/30"), errors: found },
        { code: 'export const a = cn("p-2", "text-(--accent)");', errors: found },
        { code: "export const a = `p-2 ${x} text-(--accent)`;", errors: found },
        { code: 'export const M = { on: "text-accent" };', errors: found },
        {
            code: `${disable("no-orange-text")}\nexport const a = "p-2";`,
            errors: stale(1),
        },
        {
            code: `export const a = (\n    <svg className="text-(--accent)" />\n);`,
            errors: [{ messageId: "found", line: 2, column: 21, endLine: 2, endColumn: 36 }],
        },
    ],
});

tester.run("no-faded-muted-text", plugin.rules["no-faded-muted-text"], {
    valid: [
        { code: "export const a = text-(--ink-muted)/60;" },
        { code: str("text-(--ink-muted)") },
        { code: str("text-(--ink-muted)/50") },
        { code: str("text-(--text-muted)") },
        { code: str("text-(--ink)/60") },
        { code: "// text-(--ink-muted)/60 in a comment only\nexport const a = 1;" },
        { code: `${disable("no-faded-muted-text")}\nexport const a = "text-(--ink-muted)/60";` },
    ],
    invalid: [
        {
            code: '// design-lint-disable-next-line no-faded-muted-text -- synthetic reason\nexport const a = "text-(--ink-muted)/60 text-(--text-muted)/60";',
            errors: [{ messageId: "found", line: 2, column: 41, endLine: 2, endColumn: 63 }],
        },
        {
            code: 'export const s = "design-lint-disable-next-line no-faded-muted-text -- x";\nexport const a = "text-(--ink-muted)/60";',
            errors: [{ messageId: "found", line: 2 }],
        },
        {
            code: "export const a = `design-lint-disable-next-line no-faded-muted-text -- x\ntext-(--ink-muted)/60`;",
            errors: [{ messageId: "found", line: 2 }],
        },
        { code: 'export const a = <span className="text-(--ink-muted)/60" />;', errors: found },
        { code: str("text-(--text-muted)/60"), errors: found },
        { code: str("hover:text-(--ink-muted)/60"), errors: found },
        { code: 'export const a = cn("p-2", "text-(--ink-muted)/60");', errors: found },
        { code: "export const a = `p-2 ${x} text-(--text-muted)/60`;", errors: found },
        {
            code: str("text-(--ink-muted)/60 text-(--text-muted)/60"),
            errors: [found[0], found[0]],
        },
        {
            code: `${disable("no-faded-muted-text")}\nexport const a = "p-2";`,
            errors: stale(1),
        },
    ],
});
