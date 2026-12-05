import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

// CHAOS-14923: next parses the stdout of its `tsc --showConfig` child as JSON, and that child inherits the
// dev server's NODE_OPTIONS. The preload must print and trace nothing there, and only in next's own processes.
const PRELOAD = pathToFileURL(path.resolve(__dirname, "../gc-clock.mjs")).href;
const root = mkdtempSync(path.join(tmpdir(), "gc-clock-"));

afterAll(() => {
    rmSync(root, { recursive: true, force: true });
});

function runWithPreload(scriptPath: string): string {
    mkdirSync(path.dirname(scriptPath), { recursive: true });
    writeFileSync(
        scriptPath,
        "const keep = []; for (let i = 0; i < 2e5; i++) keep.push({ i }); process.stdout.write('{}');",
    );
    const result = spawnSync(process.execPath, ["--import", PRELOAD, scriptPath], {
        encoding: "utf8",
    });
    expect(result.status).toBe(0);
    return result.stdout;
}

describe("gc-clock preload", () => {
    it("prints the clock line and traces GC in a process under next/dist", () => {
        const stdout = runWithPreload(
            path.join(root, "node_modules", "next", "dist", "bin", "next.js"),
        );
        expect(stdout).toMatch(/^GC-CLOCK pid=\d+ wall_ms=\d+ perf_ms=[\d.]+$/mu);
        expect(stdout).toMatch(/ms: (Scavenge|Mark-Compact)/u);
    });

    it("prints nothing in another node process, such as typescript's tsc", () => {
        expect(runWithPreload(path.join(root, "node_modules", "typescript", "lib", "tsc.js"))).toBe(
            "{}",
        );
    });
});
