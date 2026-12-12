import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPT = path.join(ROOT, "ci", "check-unit-shard-union.mjs");
const WORK = "/work/web";

const dirs = [];
afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

// The full list as `vitest list --filesOnly --json` writes it, each shard as a vitest JSON report.
function run(full, shards) {
    const dir = mkdtempSync(path.join(tmpdir(), "unit-shard-union-"));
    dirs.push(dir);
    const fullFile = path.join(dir, "all-files.json");
    writeFileSync(
        fullFile,
        JSON.stringify(full.map((file) => ({ file: `${WORK}/${file}`, projectName: "unit" }))),
    );
    const shardFiles = shards.map((files, index) => {
        const file = path.join(dir, `files-${index + 1}-${shards.length}.json`);
        const testResults = files.map((name) => ({ name: `${WORK}/${name}`, status: "passed" }));
        writeFileSync(file, JSON.stringify({ success: true, testResults }));
        return file;
    });
    return spawnSync(
        process.execPath,
        [SCRIPT, "--root", WORK, "--full", fullFile, ...shardFiles],
        {
            encoding: "utf8",
        },
    );
}

const FULL = [
    "src/a.test.ts",
    "src/b.test.tsx",
    "scripts/__tests__/c.test.mjs",
    "ci/__tests__/d.test.ts",
];

describe("unit shard union check (CHAOS-15423)", () => {
    it("passes and prints the counts when every file ran in exactly one shard", () => {
        const result = run(FULL, [FULL.slice(0, 2), FULL.slice(2)]);
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toContain("unit shard union: 4 files in the full list");
        expect(result.stdout).toMatch(/files-1-2\.json: 2, .*files-2-2\.json: 2\)/u);
    });

    it("fails and names a file that ran in no shard", () => {
        const result = run(FULL, [FULL.slice(0, 2), FULL.slice(2, 3)]);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("unit shard union: in no shard: ci/__tests__/d.test.ts");
        expect(result.stderr).toContain("1 in no shard, 0 in more than one, 0 unknown");
    });

    it("fails and names a file that ran in both shards", () => {
        const result = run(FULL, [FULL.slice(0, 3), FULL.slice(2)]);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain(
            "unit shard union: in more than one shard: scripts/__tests__/c.test.mjs",
        );
        expect(result.stderr).toContain("0 in no shard, 1 in more than one, 0 unknown");
    });

    it("fails and names a shard file that is not in the full list", () => {
        const result = run(FULL, [FULL.slice(0, 2), [...FULL.slice(2), "src/e.test.ts"]]);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("unit shard union: not in the full list: src/e.test.ts");
        expect(result.stderr).toContain("0 in no shard, 0 in more than one, 1 unknown");
    });
});
