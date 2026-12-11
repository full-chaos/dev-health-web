import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PLUGIN_NAME = "design-lint";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWLIST_PATH = path.join(ROOT, "design-lint.allowlist.json");

const UUID_OR_LONG_HASH_RE = /[0-9a-f]{8}-[0-9a-f]{4}-|#[0-9a-f]{8,}/iu;
const HEX_COLOR_RE = /#[0-9a-f]{3,8}\b/iu;
const PX_VALUE_RE = /(?:^|[^\w-])-?\d+(?:\.\d+)?px\b/iu;
const LABEL_PROPS = new Set(["children", "label", "title", "name", "aria-label"]);
const BUTTON_LINK_NAMES = new Set(["button", "Button", "Link", "a"]);
const CTA_STRINGS = new Set([
    "Re-orient in Cockpit",
    "Back to Metrics View",
    "Open Landscapes",
    "Open landscapes",
    "Explore Work",
    "Explore work",
    "Open Flame",
    "Open flame",
    "Evidence",
]);
const RAW_PALETTE_RE =
    /\b(?:text|bg|border|ring|from|via|to|fill|stroke|divide|outline|shadow|accent|decoration)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\d{2,3}\b/gu;
const DISABLE_PALETTE_RE =
    /design-lint-disable-next-line\s+(?:design-lint\/)?no-raw-palette-class\s+--\s+\S/u;
const PALETTE_TOKEN_TYPES = new Set(["String", "Template", "JSXText", "RegularExpression"]);
const ORANGE_TEXT_RE =
    /(?<![\w-])(?:(?:hover|group-hover|focus|focus-visible):)?text-\(--accent\)(?![\w-])|(?<![\w-])text-accent(?![\w-])/gu;
const FADED_MUTED_TEXT_RE = /text-\((?:--ink-muted|--text-muted)\)\/60/gu;
const HEX_LITERAL = /#[0-9a-fA-F]{3,8}\b/u;
const RGB_LITERAL = /\brgba?\([^\S\n]*\d/u;
const COLOUR_LITERAL_RE = new RegExp(`${HEX_LITERAL.source}|${RGB_LITERAL.source}`, "gu");
const ORANGE_FOCUS_RE =
    /(?:^|[\s"'`:])(?:[a-z-]+:)*(?:(?:group|peer)-)?(?:focus|focus-visible|focus-within):(?:ring|border|outline)(?:-[0-9a-z]+)?-(?:\(--accent\)|\[var\(--accent\)\])(?![\w-])/gu;
const INTERNAL_PATTERNS = [
    { re: /\/api\//iu, label: "/api/" },
    { re: /api\/graphql/iu, label: "api/graphql" },
    { re: /CHAOS-\d+/u, label: "CHAOS ticket id" },
    { re: /\bDEPLOYS\b/u, label: "DEPLOYS" },
    { re: /\bLINKED_INCIDENT\b/u, label: "LINKED_INCIDENT" },
    { re: /\bV1 SPARKLINE\b/iu, label: "V1 SPARKLINE" },
    { re: /\bDebug Filters\b/u, label: "Debug Filters" },
    { re: /\b(?:DETECTOR|TELEMETRY)_[A-Z0-9_]+\b/u, label: "detector/telemetry token" },
    { re: /\b(?:detector|telemetry)[A-Z][A-Za-z0-9_]*\b/u, label: "detector/telemetry token" },
];

const OVERRIDE_KEY = Symbol.for("design-lint.allowlistOverrideForTests");

export function validateAllowlist(data) {
    const problems = [];
    if (data === null || typeof data !== "object" || Array.isArray(data)) {
        throw new Error(
            "design-lint allowlist: the top level must be an object of rule name to entries",
        );
    }
    for (const [rule, entries] of Object.entries(data)) {
        if (!Array.isArray(entries)) {
            problems.push(`rule "${rule}": the value must be an array of entries`);
            continue;
        }
        entries.forEach((entry, index) => {
            const where = `rule "${rule}" entry ${index}`;
            if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
                problems.push(`${where}: the entry must be an object with file, line and reason`);
                return;
            }
            if (typeof entry.file !== "string" || entry.file === "") {
                problems.push(`${where}: missing "file" (non-empty string)`);
            }
            if (!Number.isInteger(entry.line) || entry.line < 1) {
                problems.push(`${where}: missing or invalid "line" (integer >= 1)`);
            }
            if (typeof entry.reason !== "string" || entry.reason === "") {
                problems.push(`${where}: missing "reason" (non-empty string)`);
            }
        });
    }
    if (problems.length > 0) {
        throw new Error(`design-lint allowlist is malformed:\n${problems.join("\n")}`);
    }
    return data;
}

// Test code only: gives the plugin a fixture allowlist ({} turns it off); undefined restores the file.
export function setAllowlistOverrideForTests(allowlist) {
    if (allowlist === undefined) delete globalThis[OVERRIDE_KEY];
    else globalThis[OVERRIDE_KEY] = allowlist;
}

let fileAllowlist;

function loadFileAllowlist() {
    if (fileAllowlist === undefined) {
        let raw;
        try {
            raw = fs.readFileSync(ALLOWLIST_PATH, "utf8");
        } catch (error) {
            if (error?.code !== "ENOENT") throw error;
            raw = "{}";
        }
        fileAllowlist = validateAllowlist(JSON.parse(raw));
    }
    return fileAllowlist;
}

function loadAllowlist() {
    const override = globalThis[OVERRIDE_KEY];
    return override === undefined ? loadFileAllowlist() : validateAllowlist(override);
}

loadFileAllowlist();

function toPosix(filePath) {
    return filePath.split(path.sep).join("/");
}

function relativeFile(filePath) {
    return toPosix(path.relative(ROOT, filePath));
}

function globToRegExp(glob) {
    const escaped = glob
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*\*/g, ".*")
        .replace(/\*/g, "[^/]*");
    return new RegExp(`^${escaped}$`);
}

export function allowlistEntryMatches(entry, relFile, line) {
    return entry.line === line && globToRegExp(entry.file).test(relFile);
}

// One entry hides one hit per file per rule run, the same budget as a disable comment.
function isAllowlisted(ruleName, filename, line, used) {
    const entries = loadAllowlist()[ruleName] ?? [];
    const rel = relativeFile(filename);
    const index = entries.findIndex(
        (entry, i) => !used.has(i) && allowlistEntryMatches(entry, rel, line),
    );
    if (index === -1) return false;
    used.add(index);
    return true;
}

const usedEntriesByContext = new WeakMap();

function usedEntries(context) {
    let used = usedEntriesByContext.get(context);
    if (!used) {
        used = new Set();
        usedEntriesByContext.set(context, used);
    }
    return used;
}

function hasDisableNextLine(sourceCode, ruleName, line) {
    if (line <= 1) return false;
    const previousLine = sourceCode.lines[line - 2] ?? "";
    const re = new RegExp(
        `design-lint-disable-next-line\\s+(?:${ruleName}|${PLUGIN_NAME}/${ruleName})\\s+--\\s+\\S`,
        "u",
    );
    return re.test(previousLine);
}

function shouldSkip(context, ruleName, node) {
    const sourceCode = context.sourceCode;
    const line = node.loc?.start?.line ?? 1;
    const filename = context.filename ?? sourceCode.getFilename?.() ?? "";
    return (
        hasDisableNextLine(sourceCode, ruleName, line) ||
        isAllowlisted(ruleName, filename, line, usedEntries(context))
    );
}

function report(context, ruleName, node, messageId, data = {}) {
    if (!shouldSkip(context, ruleName, node)) {
        context.report({ node, messageId, data });
    }
}

function staticString(node) {
    if (!node) return null;
    if (node.type === "Literal" && typeof node.value === "string") return node.value;
    if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
        return node.quasis.map((q) => q.value.cooked ?? q.value.raw).join("");
    }
    return null;
}

function jsxName(name) {
    if (!name) return "";
    if (name.type === "JSXIdentifier") return name.name;
    if (name.type === "JSXMemberExpression") return jsxName(name.property);
    return "";
}

function getJsxAttributeValue(node) {
    if (!node.value) return null;
    if (node.value.type === "Literal") return staticString(node.value);
    if (node.value.type === "JSXExpressionContainer") return staticString(node.value.expression);
    return null;
}

function isLabelAttribute(node) {
    return node.type === "JSXAttribute" && LABEL_PROPS.has(jsxName(node.name));
}

function isButtonOrLink(node) {
    return node?.type === "JSXElement" && BUTTON_LINK_NAMES.has(jsxName(node.openingElement.name));
}

function parentJsxElement(sourceCode, node) {
    return sourceCode
        .getAncestors(node)
        .toReversed()
        .find((ancestor) => ancestor.type === "JSXElement");
}

function isInsideFormattedCall(sourceCode, node) {
    return sourceCode
        .getAncestors(node)
        .some(
            (ancestor) =>
                ancestor.type === "CallExpression" &&
                ancestor.callee.type === "Identifier" &&
                ["formatNumber", "formatPercent"].includes(ancestor.callee.name),
        );
}

function isFormatterFunction(sourceCode, node) {
    const ancestors = sourceCode.getAncestors(node);
    return ancestors.some((ancestor, index) => {
        if (ancestor.type !== "Property") return false;
        const key = ancestor.key;
        const keyName =
            key.type === "Identifier" ? key.name : key.type === "Literal" ? String(key.value) : "";
        if (!/formatter|label|tooltip|tick|dataLabel|axisLabel/iu.test(keyName)) return false;
        return ancestors
            .slice(index)
            .some((a) => a.type === "ObjectExpression" || a.type === "ArrayExpression");
    });
}

// A disable counts only when it is a comment that ends on the line before the hit, and it
// suppresses one hit: the caller deletes the line from the set when it uses it.
function disableComments(sourceCode, disableRe) {
    const comments = sourceCode.getAllComments().filter((comment) => disableRe.test(comment.value));
    return {
        comments,
        disabledLines: new Set(comments.map((comment) => comment.loc.end.line + 1)),
    };
}

function ruleMeta(description, messages) {
    return {
        type: "problem",
        docs: { description },
        schema: [],
        messages,
    };
}

// Matches over the whole file text (as the former line scans did) and keeps only matches whose
// last character lies in a String, Template, JSXText or RegularExpression token, so comments are not
// checked. With anyToken, a match in any token counts (a call such as rgba(0, 0, 0, 0.5) ends in a number).
function sourceMatchRule({ ruleName, re, description, found, anyToken = false }) {
    const disableRe = new RegExp(
        `design-lint-disable-next-line\\s+(?:${PLUGIN_NAME}/)?${ruleName}\\s+--\\s+\\S`,
        "u",
    );
    return {
        meta: ruleMeta(description, {
            found,
            staleDisable: `This design-lint-disable-next-line ${ruleName} comment suppresses nothing; remove it.`,
        }),
        create(context) {
            const sourceCode = context.sourceCode;
            const filename = context.filename ?? sourceCode.getFilename?.() ?? "";
            return {
                "Program:exit"() {
                    const tokens = sourceCode.ast.tokens;
                    const tokenAt = (index) => {
                        let lo = 0;
                        let hi = tokens.length - 1;
                        while (lo <= hi) {
                            const mid = (lo + hi) >> 1;
                            const token = tokens[mid];
                            if (index < token.range[0]) hi = mid - 1;
                            else if (index >= token.range[1]) lo = mid + 1;
                            else return token;
                        }
                        return null;
                    };
                    const hitLines = new Set();
                    const used = new Set();
                    const { comments, disabledLines } = disableComments(sourceCode, disableRe);
                    for (const match of sourceCode.text.matchAll(re)) {
                        const token = tokenAt(match.index + match[0].length - 1);
                        if (!token || (!anyToken && !PALETTE_TOKEN_TYPES.has(token.type))) continue;
                        const lead = /^[\s"'`:]/u.test(match[0]) ? 1 : 0;
                        const found = match[0].slice(lead);
                        const start = sourceCode.getLocFromIndex(match.index + lead);
                        const end = sourceCode.getLocFromIndex(match.index + match[0].length);
                        hitLines.add(start.line);
                        if (
                            disabledLines.delete(start.line) ||
                            isAllowlisted(ruleName, filename, start.line, used)
                        )
                            continue;
                        context.report({
                            loc: { start, end },
                            messageId: "found",
                            data: { value: found },
                        });
                    }
                    for (const comment of comments) {
                        if (!hitLines.has(comment.loc.end.line + 1))
                            context.report({ loc: comment.loc, messageId: "staleDisable" });
                    }
                },
            };
        },
    };
}

const rules = {
    "no-orange-text": sourceMatchRule({
        ruleName: "no-orange-text",
        re: ORANGE_TEXT_RE,
        description: "Disallow orange (--accent) text; links and actions use the action colour.",
        found: "Orange text '{{value}}' is not for links or actions; use --accent-text for selection and eyebrows, --accent-2 for links.",
    }),
    "no-faded-muted-text": sourceMatchRule({
        ruleName: "no-faded-muted-text",
        re: FADED_MUTED_TEXT_RE,
        description: "Disallow the 60 percent fade on the muted text tokens.",
        found: "Use the muted text token without the 60 percent fade; found '{{value}}'.",
    }),
    "no-colour-literal": sourceMatchRule({
        ruleName: "no-colour-literal",
        re: COLOUR_LITERAL_RE,
        description:
            "Disallow hex and rgb() colour literals in the chart modules; use chartTheme tokens.",
        found: "Colour literal '{{value}}'; chart colours come from the theme tokens through chartTheme.",
        anyToken: true,
    }),
    "no-orange-focus": sourceMatchRule({
        ruleName: "no-orange-focus",
        re: ORANGE_FOCUS_RE,
        description: "Disallow focus rings and focus borders that use the bare --accent token.",
        found: "Focus ring or border '{{value}}' uses the bare --accent token; use --accent-2.",
    }),
    "no-raw-palette-class": {
        meta: ruleMeta("Disallow raw Tailwind palette classes; use theme tokens.", {
            rawPalette:
                "Raw palette class '{{value}}' ignores the theme; use a theme token (docs/design-system.md Part C).",
            staleDisable:
                "This design-lint-disable-next-line no-raw-palette-class comment suppresses nothing; remove it.",
        }),
        create(context) {
            const ruleName = "no-raw-palette-class";
            const sourceCode = context.sourceCode;
            const filename = context.filename ?? sourceCode.getFilename?.() ?? "";
            return {
                "Program:exit"() {
                    const hitLines = new Set();
                    const used = new Set();
                    const { comments, disabledLines } = disableComments(
                        sourceCode,
                        DISABLE_PALETTE_RE,
                    );
                    for (const token of sourceCode.ast.tokens) {
                        if (!PALETTE_TOKEN_TYPES.has(token.type)) continue;
                        for (const match of token.value.matchAll(RAW_PALETTE_RE)) {
                            const from = token.range[0] + match.index;
                            const start = sourceCode.getLocFromIndex(from);
                            const end = sourceCode.getLocFromIndex(from + match[0].length);
                            hitLines.add(start.line);
                            if (
                                disabledLines.delete(start.line) ||
                                isAllowlisted(ruleName, filename, start.line, used)
                            )
                                continue;
                            context.report({
                                loc: { start, end },
                                messageId: "rawPalette",
                                data: { value: match[0] },
                            });
                        }
                    }
                    for (const comment of comments) {
                        if (!hitLines.has(comment.loc.end.line + 1))
                            context.report({ loc: comment.loc, messageId: "staleDisable" });
                    }
                },
            };
        },
    },
    "no-raw-id-in-jsx": {
        meta: ruleMeta("Disallow raw UUID/hash identifiers in JSX labels.", {
            rawId: "Render entity ids through EntityLabel; raw UUID/hash literal '{{value}}' is user-facing.",
        }),
        create(context) {
            function check(node, value) {
                if (!value || !UUID_OR_LONG_HASH_RE.test(value) || /\bUnresolved\b/u.test(value))
                    return;
                report(context, "no-raw-id-in-jsx", node, "rawId", {
                    value: value.trim().slice(0, 80),
                });
            }
            return {
                JSXText(node) {
                    check(node, node.value);
                },
                JSXExpressionContainer(node) {
                    check(node, staticString(node.expression));
                },
                JSXAttribute(node) {
                    if (isLabelAttribute(node)) check(node, getJsxAttributeValue(node));
                },
            };
        },
    },
    "no-hardcoded-style": {
        meta: ruleMeta("Disallow hardcoded style colors and pixel values.", {
            hardcodedStyle:
                "Use design tokens from docs/design-system.md Part C instead of hardcoded '{{value}}'.",
        }),
        create(context) {
            function check(node, value) {
                if (!value) return;
                const match = value.match(HEX_COLOR_RE) ?? value.match(PX_VALUE_RE);
                if (match)
                    report(context, "no-hardcoded-style", node, "hardcodedStyle", {
                        value: match[0],
                    });
            }
            return {
                JSXAttribute(node) {
                    const name = jsxName(node.name);
                    if (!["className", "style"].includes(name)) return;
                    check(node, getJsxAttributeValue(node));
                    if (name === "style" && node.value?.type === "JSXExpressionContainer") {
                        const expression = node.value.expression;
                        if (expression.type === "ObjectExpression") {
                            for (const property of expression.properties) {
                                if (property.type === "Property")
                                    check(property.value, staticString(property.value));
                            }
                        }
                    }
                },
                TaggedTemplateExpression(node) {
                    const tag = context.sourceCode.getText(node.tag);
                    if (/^(styled|css)(\.|$)/u.test(tag)) check(node, staticString(node.quasi));
                },
            };
        },
    },
    "cta-from-registry": {
        meta: ruleMeta("Require CTA labels to come from the CTA registry.", {
            cta: "Use CTA_LABELS from src/lib/design/cta.ts for CTA label '{{value}}'.",
        }),
        create(context) {
            function check(node, value, buttonLikeOnly = false) {
                const trimmed = value?.replace(/\s+/gu, " ").trim();
                if (!trimmed) return;
                const parent = parentJsxElement(context.sourceCode, node);
                if (buttonLikeOnly && !isButtonOrLink(parent)) return;
                if (
                    CTA_STRINGS.has(trimmed) ||
                    (isButtonOrLink(parent) && /^[A-Z][\w ,'-]{2,80}$/u.test(trimmed))
                ) {
                    report(context, "cta-from-registry", node, "cta", { value: trimmed });
                }
            }
            return {
                JSXText(node) {
                    check(node, node.value, true);
                },
                JSXExpressionContainer(node) {
                    check(node, staticString(node.expression), true);
                },
                JSXAttribute(node) {
                    if (isLabelAttribute(node)) check(node, getJsxAttributeValue(node));
                },
            };
        },
    },
    "no-internal-leak": {
        meta: ruleMeta(
            "Disallow internal API, ticket, detector, and telemetry tokens in UI text.",
            {
                internal: "Do not expose internal token '{{value}}' in user-facing UI text.",
            },
        ),
        create(context) {
            function check(node, value) {
                if (!value) return;
                const match = INTERNAL_PATTERNS.find(({ re }) => re.test(value));
                if (match)
                    report(context, "no-internal-leak", node, "internal", { value: match.label });
            }
            return {
                JSXText(node) {
                    check(node, node.value);
                },
                JSXExpressionContainer(node) {
                    check(node, staticString(node.expression));
                },
                JSXAttribute(node) {
                    if (isLabelAttribute(node)) check(node, getJsxAttributeValue(node));
                },
            };
        },
    },
    "chart-values-formatted": {
        meta: ruleMeta("Require chart numeric label values to use shared number formatters.", {
            chartValue:
                "Chart value labels must use formatNumber() or formatPercent(), not raw number-to-string conversion.",
        }),
        create(context) {
            function check(node) {
                if (
                    !isFormatterFunction(context.sourceCode, node) ||
                    isInsideFormattedCall(context.sourceCode, node)
                )
                    return;
                report(context, "chart-values-formatted", node, "chartValue");
            }
            return {
                CallExpression(node) {
                    if (
                        node.callee.type === "MemberExpression" &&
                        ["toString", "toFixed", "toLocaleString"].includes(
                            node.callee.property.name,
                        )
                    ) {
                        check(node);
                    }
                    if (node.callee.type === "Identifier" && node.callee.name === "String")
                        check(node);
                },
            };
        },
    },
};

export default {
    meta: { name: "eslint-plugin-design-lint" },
    rules,
};
