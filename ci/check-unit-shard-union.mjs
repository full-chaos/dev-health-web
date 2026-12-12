#!/usr/bin/env node
// CHAOS-15423: proves the unit shards ran every test file exactly once. --full is `vitest list --filesOnly --json`
// output; each further file is one shard's vitest JSON report. Exit 1 names each file in no shard, in more than one
// shard, or not in the full list; exit 2 is a usage or input error.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function filesOf(report, root) {
    let files;
    if (Array.isArray(report)) files = report.map((entry) => entry.file);
    else if (Array.isArray(report?.testResults))
        files = report.testResults.map((entry) => entry.name);
    else throw new Error("not a vitest file list or JSON report");
    return files.map((file) => {
        if (typeof file !== "string" || file === "") throw new Error("an entry names no file");
        const relative = path.isAbsolute(file) ? path.relative(root, file) : path.normalize(file);
        return relative.split(path.sep).join("/");
    });
}

function checkUnion(full, shards) {
    const known = new Set(full);
    const runs = new Map();
    for (const shard of shards) {
        for (const file of new Set(shard)) runs.set(file, (runs.get(file) ?? 0) + 1);
    }
    const missing = [...known].filter((file) => !runs.has(file)).sort();
    const duplicated = [...runs]
        .filter(([, count]) => count > 1)
        .map(([file]) => file)
        .sort();
    const unknown = [...runs.keys()].filter((file) => !known.has(file)).sort();
    return {
        missing,
        duplicated,
        unknown,
        ok: !missing.length && !duplicated.length && !unknown.length,
    };
}

function parseArgs(argv) {
    const args = { root: process.cwd(), full: undefined, shards: [] };
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] === "--full") args.full = argv[++i];
        else if (argv[i] === "--root") args.root = argv[++i];
        else args.shards.push(argv[i]);
    }
    if (!args.full || !args.root || args.shards.length === 0) {
        throw new Error(
            "usage: check-unit-shard-union.mjs [--root <dir>] --full <list.json> <shard.json>...",
        );
    }
    return args;
}

function main(argv) {
    let full;
    let shards;
    try {
        const args = parseArgs(argv);
        const read = (file) =>
            filesOf(JSON.parse(readFileSync(file, "utf8")), path.resolve(args.root));
        full = read(args.full);
        shards = args.shards.map((file) => ({ file, files: read(file) }));
    } catch (cause) {
        console.error(`unit shard union: ${cause.message}`);
        return 2;
    }
    const result = checkUnion(
        full,
        shards.map((shard) => shard.files),
    );
    const counts = shards.map((shard) => `${shard.file}: ${new Set(shard.files).size}`).join(", ");
    if (result.ok) {
        console.log(
            `unit shard union: ${new Set(full).size} files in the full list, each ran in exactly one shard (${counts})`,
        );
        return 0;
    }
    for (const [label, files] of [
        ["in no shard", result.missing],
        ["in more than one shard", result.duplicated],
        ["not in the full list", result.unknown],
    ]) {
        for (const file of files) console.error(`unit shard union: ${label}: ${file}`);
    }
    console.error(
        `unit shard union FAILED: ${result.missing.length} in no shard, ${result.duplicated.length} in more than one, ${result.unknown.length} unknown (${counts})`,
    );
    return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    process.exitCode = main(process.argv.slice(2));
}
