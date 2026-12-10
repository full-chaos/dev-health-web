#!/usr/bin/env node
// CHAOS-15217: builds src/lib/acr/streamValidators.{js,d.ts} (Ajv standalone, not committed) from
// the vendored ACR schemas. Same generator and options as the committed validators.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BUILT_STANDALONE_MODULES, standaloneArtifacts } from "./acr-contract-artifacts.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCHEMA_DIR = path.join(ROOT, "src/lib/acr/contracts/schemas");
const OUTPUT_DIR = path.join(ROOT, "src/lib/acr");
const PRETTIER_OPTIONS = Object.freeze({
    parser: "typescript",
    printWidth: 100,
    semi: true,
    singleQuote: false,
    tabWidth: 4,
    trailingComma: "all",
    useTabs: false,
});

export async function generateStreamValidators({
    schemaDir = SCHEMA_DIR,
    outputDir = OUTPUT_DIR,
} = {}) {
    const schemaFiles = fs
        .readdirSync(schemaDir)
        .filter((name) => name.endsWith(".json"))
        .sort((left, right) => left.localeCompare(right))
        .map((name) => ({
            path: `contracts/jsonschema/v1/${name}`,
            contents: fs.readFileSync(path.join(schemaDir, name), "utf8"),
        }));
    const artifacts = await standaloneArtifacts(
        schemaFiles,
        PRETTIER_OPTIONS,
        BUILT_STANDALONE_MODULES,
    );
    let written = 0;
    for (const [relativePath, contents] of Object.entries(artifacts)) {
        const destination = path.join(outputDir, path.basename(relativePath));
        if (fs.existsSync(destination) && fs.readFileSync(destination, "utf8") === contents) {
            continue;
        }
        const staged = `${destination}.${String(process.pid)}.tmp`;
        fs.writeFileSync(staged, contents);
        fs.renameSync(staged, destination);
        written += 1;
    }
    return written;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    generateStreamValidators().then(
        (written) =>
            process.stdout.write(`Stream validators: ${String(written)} file(s) written.\n`),
        (error) => {
            process.stderr.write(
                `Stream validators failed: ${error instanceof Error ? error.message : "unexpected failure"}\n`,
            );
            process.exitCode = 1;
        },
    );
}
