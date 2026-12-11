import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import plugin, {
    setAllowlistOverrideForTests,
    validateAllowlist,
} from "../../eslint-plugin-design-lint/index.mjs";
import {
    createGuardEslint,
    findStaleAllowlistEntries,
    lintForDesignHits,
    walkSrcFiles,
} from "./design-lint-guard-helpers.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const PROBE = `${root}/src/components/auth/__probe__.tsx`;
const PROBE_REL = "src/components/auth/__probe__.tsx";
const RULE = "no-raw-palette-class";
const HIT = 'export const a = "bg-red-500";';
const BUDGET_MS = 120_000;

const entry = (patch) => ({ file: PROBE_REL, line: 1, reason: "synthetic reason", ...patch });

afterEach(() => setAllowlistOverrideForTests(undefined));

describe("allowlist entry form", () => {
    it("the plugin still loads", () => {
        expect(plugin.meta.name).toBe("eslint-plugin-design-lint");
    });

    it.each([
        ["no line", entry({ line: undefined }), /line/u],
        ["line 0", entry({ line: 0 }), /line/u],
        ["line 1.5", entry({ line: 1.5 }), /line/u],
        ["line as string", entry({ line: "1" }), /line/u],
        ["no file", entry({ file: undefined }), /file/u],
        ["no reason", entry({ reason: undefined }), /reason/u],
        ["not an object", "src/**", /entry/u],
    ])(
        "%s: the lint is refused with a clear error and the planted hit is not hidden",
        async (_name, bad, what) => {
            setAllowlistOverrideForTests({ [RULE]: [bad] });
            await expect(
                lintForDesignHits(createGuardEslint(root), [{ filePath: PROBE, text: HIT }]),
            ).rejects.toThrow(new RegExp(`${RULE}[\\s\\S]*entry 0[\\s\\S]*${what.source}`, "u"));
            expect(() => validateAllowlist({ [RULE]: [bad] })).toThrow(what);
        },
        BUDGET_MS,
    );

    it("a rule value that is not an array is refused", () => {
        expect(() => validateAllowlist({ [RULE]: {} })).toThrow(RULE);
    });

    it(
        "a well-formed entry hides only the hit on its line",
        async () => {
            const eslint = createGuardEslint(root);
            setAllowlistOverrideForTests({ [RULE]: [entry({ line: 1 })] });
            expect(await lintForDesignHits(eslint, [{ filePath: PROBE, text: HIT }])).toEqual([]);
            setAllowlistOverrideForTests({ [RULE]: [entry({ line: 2 })] });
            const hits = await lintForDesignHits(eslint, [{ filePath: PROBE, text: HIT }]);
            expect(hits).toHaveLength(1);
        },
        BUDGET_MS,
    );
});

describe("stale allowlist entry", () => {
    it(
        "an entry that matches no hit is reported",
        async () => {
            setAllowlistOverrideForTests({});
            const hits = await lintForDesignHits(createGuardEslint(root), [
                { filePath: PROBE, text: HIT },
            ]);
            const live = entry({ line: 1 });
            const stale = entry({ line: 7 });
            const other = entry({ file: "src/none.tsx" });
            const wrongRule = entry({});
            const result = findStaleAllowlistEntries(
                { [RULE]: [live, stale, other], "no-orange-text": [wrongRule] },
                hits,
                root,
            );
            expect(result.map((r) => `${r.rule}:${r.index}`)).toEqual([
                `${RULE}:1`,
                `${RULE}:2`,
                "no-orange-text:0",
            ]);
        },
        BUDGET_MS,
    );

    it(
        "no entry of design-lint.allowlist.json is stale in src",
        async () => {
            const allowlist = JSON.parse(
                readFileSync(join(root, "design-lint.allowlist.json"), "utf8"),
            );
            setAllowlistOverrideForTests({});
            const files = walkSrcFiles(join(root, "src")).map((filePath) => ({ filePath }));
            const hits = await lintForDesignHits(createGuardEslint(root), files);
            const stale = findStaleAllowlistEntries(allowlist, hits, root);
            expect(stale.map((s) => `${s.rule} entry ${s.index} ${s.file}:${s.line}`)).toEqual([]);
            expect(hits.map((h) => relative(root, h.file))).toEqual([]);
        },
        BUDGET_MS * 4,
    );
});

describe("allowlist source", () => {
    it("the plugin and eslint.config.mjs read no allowlist env var", () => {
        for (const file of ["eslint-plugin-design-lint/index.mjs", "eslint.config.mjs"]) {
            const source = readFileSync(join(root, file), "utf8");
            expect(
                source.match(/process\.env[^\n]*allowlist|ALLOWLIST[^\n]*process\.env/giu),
            ).toBeNull();
            expect(source).not.toMatch(/DESIGN_LINT_ALLOWLIST/u);
        }
    });
});
