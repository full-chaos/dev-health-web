import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

import { readScanAllowlist, scanFiles } from "../design-lint.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const PROBE = join(root, "src/components/auth/__probe__.tsx");
const PROBE_REL = "src/components/auth/__probe__.tsx";
const RULE = "no-internal-leak";
const TEXT = "export const A = () => <p>CHAOS-123</p>;\nexport const B = () => <p>CHAOS-456</p>;\n";
const dir = mkdtempSync(join(tmpdir(), "design-lint-scan-"));

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const writeAllowlist = (name, text) => {
    const file = join(dir, name);
    writeFileSync(file, text);
    return file;
};

describe("design-lint scan allowlist", () => {
    it("a line-less entry in the file is refused", () => {
        const file = writeAllowlist(
            "lineless.json",
            JSON.stringify({ [RULE]: [{ file: "src/**", reason: "synthetic reason" }] }),
        );
        expect(() => readScanAllowlist(file)).toThrow(/entry 0[\s\S]*line/u);
    });

    it("invalid JSON is refused, not read as an empty allowlist", () => {
        const file = writeAllowlist("broken.json", "{ not json");
        expect(() => readScanAllowlist(file)).toThrow();
    });

    it("a missing file is an empty allowlist", () => {
        expect(readScanAllowlist(join(dir, "absent.json"))).toEqual({});
    });

    it("a line-less entry given to the scan is refused and hides nothing", () => {
        expect(() =>
            scanFiles([{ filePath: PROBE, text: TEXT }], {
                [RULE]: [{ file: "src/**", reason: "synthetic reason" }],
            }),
        ).toThrow(/line/u);
    });

    it("a well-formed entry hides only the hit on its line", () => {
        const none = scanFiles([{ filePath: PROBE, text: TEXT }], {});
        expect(none.map((f) => `${f.rule}:${f.line}`)).toEqual([`${RULE}:1`, `${RULE}:2`]);
        const one = scanFiles([{ filePath: PROBE, text: TEXT }], {
            [RULE]: [{ file: PROBE_REL, line: 1, reason: "synthetic reason" }],
        });
        expect(one.map((f) => `${f.rule}:${f.line}`)).toEqual([`${RULE}:2`]);
    });

    it("the real allowlist file is valid for the scan", () => {
        expect(() => readScanAllowlist()).not.toThrow();
    });
});

describe("design-lint scan command", () => {
    const runScan = (scriptPath) =>
        spawnSync(process.execPath, [scriptPath], { cwd: root, encoding: "utf8" });

    it.each([
        ["the relative path", () => "scripts/design-lint.mjs"],
        [
            "a symlink to the script",
            () => {
                const link = join(dir, "design-lint-link.mjs");
                symlinkSync(join(root, "scripts/design-lint.mjs"), link);
                return link;
            },
        ],
    ])(
        "run by %s, it scans src and prints the summary",
        (_name, scriptPath) => {
            const result = runScan(scriptPath());
            expect(result.stdout).toContain("Design lint static scan summary:");
            expect(result.status).toBe(0);
        },
        60_000,
    );
});
