#!/usr/bin/env -S pnpm tsx
/**
 * CHAOS-14705: re-anchors every src/proxy.ts anchor in
 * contracts/auth/v1/endpoint-profiles.web.json to the non-public branch of
 * handleRequest (`if (!isPublicPath(pathname)) { ... }`), and rewrites the
 * line numbers quoted in the prose of the rows that describe that branch.
 * ci/gate_web_auth_profiles.ts (anchor_stale) fails any other range.
 *
 *   pnpm tsx ci/reanchor_proxy_profiles.ts           rewrite the profile file
 *   pnpm tsx ci/reanchor_proxy_profiles.ts --check   exit 1 if a rewrite would change it
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const PROXY = resolve(ROOT, "src/proxy.ts");
const PROFILES = resolve(ROOT, "contracts/auth/v1/endpoint-profiles.web.json");

const STALE_PROSE = "(lines 348-366, gated by isPublicPath at 100-104)";

function blockEnd(lines: string[], start: number): number {
    const indent = /^\s*/.exec(lines[start])![0];
    for (let i = start + 1; i < lines.length; i++) {
        if (lines[i] === `${indent}}`) return i;
    }
    throw new Error(`no closing brace for the block at src/proxy.ts:${start + 1}`);
}

function locate(): { branch: [number, number]; auth: number; publicFn: [number, number] } {
    const lines = readFileSync(PROXY, "utf8").split("\n");
    const find = (needle: string, from = 0): number => {
        const hits = lines
            .map((l, i) => (i >= from && l.includes(needle) ? i : -1))
            .filter((i) => i >= 0);
        if (hits.length !== 1)
            throw new Error(
                `expected exactly one \`${needle}\` in src/proxy.ts, got ${hits.length}`,
            );
        return hits[0];
    };
    const branch = find("if (!isPublicPath(pathname)) {");
    const end = blockEnd(lines, branch);
    const auth = lines.findIndex(
        (l, i) => i > branch && i < end && l.includes("boundedProxyAuth("),
    );
    if (auth < 0) throw new Error("no boundedProxyAuth( inside the non-public branch");
    const fn = find("export function isPublicPath(");
    return {
        branch: [branch + 1, end + 1],
        auth: auth + 1,
        publicFn: [fn + 1, blockEnd(lines, fn) + 1],
    };
}

export function reanchor(text: string): string {
    const { branch, auth, publicFn } = locate();
    const prose = `(lines ${branch[0]}-${branch[1]}: boundedProxyAuth at :${auth}, in the branch for a pathname that isPublicPath at ${publicFn[0]}-${publicFn[1]} does not accept)`;
    return text
        .replace(
            /("path": "src\/proxy\.ts",\s*"line": )\d+(,\s*"line_end": )\d+/g,
            `$1${branch[0]}$2${branch[1]}`,
        )
        .split(STALE_PROSE)
        .join(prose);
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    const before = readFileSync(PROFILES, "utf8");
    const after = reanchor(before);
    if (process.argv.includes("--check")) {
        if (after !== before) {
            console.error(
                "endpoint-profiles.web.json src/proxy.ts anchors are stale; run ci/reanchor_proxy_profiles.ts",
            );
            process.exit(1);
        }
    } else if (after !== before) {
        writeFileSync(PROFILES, after);
    }
}
