import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { ESLint } from "eslint";

import { allowlistEntryMatches } from "../../eslint-plugin-design-lint/index.mjs";

// Runs the repo's own ESLint config with inline config off, so no native eslint comment can hide
// a design-lint report, and only the design-lint/* rules that the config enables.
export function createGuardEslint(root) {
    return new ESLint({
        cwd: root,
        allowInlineConfig: false,
        ruleFilter: ({ ruleId }) => ruleId.startsWith("design-lint/"),
    });
}

// inputs: { filePath } to lint the file on disk, { filePath, text } to lint a planted text.
export async function lintForDesignHits(eslint, inputs) {
    const hits = [];
    const collect = (results) => {
        for (const result of results) {
            for (const message of result.messages) {
                if (!message.fatal && !message.ruleId?.startsWith("design-lint/")) continue;
                hits.push({
                    file: result.filePath,
                    line: message.line,
                    ruleId: message.ruleId ?? "fatal",
                    message: message.message,
                });
            }
        }
    };
    const paths = inputs.filter((input) => input.text === undefined).map((i) => i.filePath);
    if (paths.length > 0) collect(await eslint.lintFiles(paths));
    for (const { filePath, text } of inputs.filter((input) => input.text !== undefined)) {
        collect(await eslint.lintText(text, { filePath }));
    }
    return hits;
}

export function walkSrcFiles(dir, out = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            walkSrcFiles(full, out);
        } else if (/\.(ts|tsx)$/u.test(entry.name) && !/\.test\./u.test(entry.name)) {
            out.push(full);
        }
    }
    return out;
}

// hits must come from a run with the allowlist off. Each hit takes the first unused matching
// entry of its file (the plugin budget: one hit per entry per file); an entry no hit takes is stale.
export function findStaleAllowlistEntries(allowlist, hits, root) {
    const stale = [];
    for (const [rule, entries] of Object.entries(allowlist)) {
        const taken = new Set();
        const usedByFile = new Map();
        for (const hit of hits) {
            if (hit.ruleId !== `design-lint/${rule}`) continue;
            const rel = relative(root, hit.file).split("\\").join("/");
            if (!usedByFile.has(rel)) usedByFile.set(rel, new Set());
            const used = usedByFile.get(rel);
            const index = entries.findIndex(
                (entry, i) => !used.has(i) && allowlistEntryMatches(entry, rel, hit.line),
            );
            if (index === -1) continue;
            used.add(index);
            taken.add(index);
        }
        entries.forEach((entry, index) => {
            if (!taken.has(index)) stale.push({ rule, index, file: entry.file, line: entry.line });
        });
    }
    return stale;
}

const HOOK_NAMES = /setAllowlistOverrideForTests|design-lint\.allowlistOverrideForTests/u;
const PLUGIN_FILE = "eslint-plugin-design-lint/index.mjs";
const OVERRIDE_KEY_USES = 4;

const HOOK_MATCHER_FILE = "scripts/__tests__/design-lint-guard-helpers.mjs";

// Only the plugin, the docs, the test files and this matcher file may name the test hook or its key.
export function namesDesignLintHook(file, text) {
    if (file === PLUGIN_FILE || file === HOOK_MATCHER_FILE || file.endsWith(".md")) return false;
    if (file.startsWith("scripts/__tests__/") && /\.test\./u.test(file)) return false;
    return HOOK_NAMES.test(text);
}

// The plugin reads no process state, and names the key only at its 4 sites (the definition,
// the 2 writes in the hook, the read in loadAllowlist).
export function pluginSourceProblems(source) {
    const problems = [];
    if (/\bprocess\b/u.test(source)) problems.push('the plugin names "process"');
    const uses = source.match(/\bOVERRIDE_KEY\b/gu)?.length ?? 0;
    if (uses !== OVERRIDE_KEY_USES) {
        problems.push(`OVERRIDE_KEY is used ${uses} times, not ${OVERRIDE_KEY_USES}`);
    }
    return problems;
}
