import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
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
    hookProblemInFile,
    namesDesignLintHook,
    pluginSourceProblems,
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
        "one entry hides one hit: two hits on its line leave one",
        async () => {
            const eslint = createGuardEslint(root);
            const two = 'export const a = "bg-red-500 text-blue-600";';
            setAllowlistOverrideForTests({});
            expect(await lintForDesignHits(eslint, [{ filePath: PROBE, text: two }])).toHaveLength(
                2,
            );
            setAllowlistOverrideForTests({ [RULE]: [entry({ line: 1 })] });
            expect(await lintForDesignHits(eslint, [{ filePath: PROBE, text: two }])).toHaveLength(
                1,
            );
            setAllowlistOverrideForTests({ [RULE]: [entry({ line: 1 }), entry({ line: 1 })] });
            expect(await lintForDesignHits(eslint, [{ filePath: PROBE, text: two }])).toEqual([]);
        },
        BUDGET_MS,
    );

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
        "a stale disable report on the line takes no entry",
        async () => {
            setAllowlistOverrideForTests({});
            const text = `${HIT} // design-lint-disable-next-line ${RULE} -- synthetic reason`;
            const hits = await lintForDesignHits(createGuardEslint(root), [
                { filePath: PROBE, text },
            ]);
            expect(hits.filter((hit) => hit.line === 1)).toHaveLength(2);
            const result = findStaleAllowlistEntries(
                { [RULE]: [entry({ line: 1 }), entry({ line: 1 })] },
                hits,
                root,
            );
            expect(result.map((r) => `${r.rule}:${r.index}`)).toEqual([`${RULE}:1`]);
        },
        BUDGET_MS,
    );

    it(
        "a spare second entry for a line with one hit is stale",
        async () => {
            setAllowlistOverrideForTests({});
            const hits = await lintForDesignHits(createGuardEslint(root), [
                { filePath: PROBE, text: HIT },
            ]);
            expect(hits).toHaveLength(1);
            const result = findStaleAllowlistEntries(
                { [RULE]: [entry({ line: 1 }), entry({ line: 1 })] },
                hits,
                root,
            );
            expect(result.map((r) => `${r.rule}:${r.index}`)).toEqual([`${RULE}:1`]);
        },
        BUDGET_MS,
    );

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
    const PLUGIN = "eslint-plugin-design-lint/index.mjs";
    const planted =
        'import { setAllowlistOverrideForTests } from "./eslint-plugin-design-lint/index.mjs";';

    it("the matcher sees a non-test file that names the hook or its key (control)", () => {
        expect(namesDesignLintHook("eslint.config.mjs", planted)).toBe(true);
        expect(namesDesignLintHook("ci/run_tests.sh", "node --import=" + planted)).toBe(true);
        expect(
            namesDesignLintHook("Dockerfile", "ENV X=design-lint.allowlistOverrideForTests"),
        ).toBe(true);
        expect(namesDesignLintHook("scripts/__tests__/other-helper.mjs", planted)).toBe(true);
        expect(namesDesignLintHook("scripts/__tests__/x.test.mjs", planted)).toBe(false);
        expect(namesDesignLintHook("scripts/__tests__/a.test.d/x.mjs", planted)).toBe(true);
        expect(namesDesignLintHook("scripts/__tests__/lint-setup.test.cjs", planted)).toBe(true);
        expect(namesDesignLintHook("docs/design-lint.md", planted)).toBe(false);
        expect(namesDesignLintHook(PLUGIN, planted)).toBe(false);
    });

    it("the file check reads UTF-16 with a BOM, skips binary types and names other NUL files (control)", () => {
        const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(planted, "utf16le")]);
        const be = Buffer.from(le);
        be.swap16();
        expect(hookProblemInFile("ci/x.txt", le)).toMatch(/names/u);
        expect(hookProblemInFile("ci/x.txt", be)).toMatch(/names/u);
        expect(hookProblemInFile("ci/x.txt", Buffer.from("a\0b"))).toMatch(/NUL/u);
        expect(hookProblemInFile("public/x.png", Buffer.from("a\0b"))).toBeNull();
        expect(hookProblemInFile("ci/x.sh", Buffer.from(planted))).toMatch(/names/u);
        expect(hookProblemInFile("ci/x.sh", Buffer.from("echo ok"))).toBeNull();
    });

    it("the file check scans the UTF-8 text of a file with a UTF-16 BOM too (control)", () => {
        const body = Buffer.from(`\n${planted}`);
        const even = body.length % 2 === 0 ? body : Buffer.concat([body, Buffer.from("\n")]);
        const file = Buffer.concat([Buffer.from([0xff, 0xfe]), even]);
        expect(hookProblemInFile("ci/x.sh", file)).toMatch(/names/u);
    });

    it("the file check scans the NUL-stripped text of a BOM file of another byte order or offset (control)", () => {
        const text = Buffer.from(planted, "utf16le");
        const swapped = Buffer.from(text).swap16();
        const rows = [
            Buffer.concat([Buffer.from([0xfe, 0xff]), text]),
            Buffer.concat([Buffer.from([0xff, 0xfe]), swapped]),
            Buffer.concat([Buffer.from([0xff, 0xfe, 0x20]), text, Buffer.from([0x20])]),
        ];
        for (const file of rows) {
            expect(hookProblemInFile("ci/x.txt", file)).toMatch(/names/u);
        }
    });

    it("the file check names a BOM file whose UTF-16 text holds U+0000 (control)", () => {
        const units = [...planted].map((c) => {
            const unit = Buffer.alloc(4);
            unit.writeUInt32LE(c.codePointAt(0));
            return unit;
        });
        const utf32 = Buffer.concat([Buffer.from([0xff, 0xfe, 0, 0]), ...units]);
        expect(hookProblemInFile("ci/x.txt", utf32)).toMatch(/U\+0000/u);
    });

    it("the file check names a BOM file with an odd byte count and does not throw (control)", () => {
        for (const bom of [
            [0xff, 0xfe],
            [0xfe, 0xff],
        ]) {
            const odd = Buffer.concat([Buffer.from(bom), Buffer.from("abc")]);
            expect(hookProblemInFile("ci/x.txt", odd)).toMatch(/odd byte count/u);
        }
    });

    it("no tracked file outside the allowed set names the hook or its key", () => {
        const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" })
            .split("\0")
            .filter(Boolean);
        expect(files.length).toBeGreaterThan(100);
        const problems = files.flatMap((file) => {
            const full = join(root, file);
            if (!existsSync(full)) return [];
            const problem = hookProblemInFile(file, readFileSync(full));
            return problem ? [`${file}: ${problem}`] : [];
        });
        expect(problems).toEqual([]);
    });

    it("the plugin check sees the planted variants (control)", () => {
        const source = readFileSync(join(root, PLUGIN), "utf8");
        expect(pluginSourceProblems(source)).toEqual([]);
        const variants = [
            'import { env } from "node:process";',
            "globalThis[OVERRIDE_KEY] ??= {};",
            "Reflect.set(globalThis, OVERRIDE_KEY, {});",
        ];
        for (const variant of variants) {
            expect(pluginSourceProblems(`${source}\n${variant}\n`)).not.toEqual([]);
        }
    });
});
