import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { compile } from "json-schema-to-typescript";
import { format } from "prettier";
import ts from "typescript";

export {
    acquireArtifactLock,
    assertCurrent,
    currentArtifacts,
    readPinnedSourceFiles,
    removeStaleArtifacts,
    writeArtifacts,
} from "./acr-contract-filesystem.mjs";
import { sha256 } from "./acr-contract-filesystem.mjs";

export function artifactPath(sourcePath) {
    if (sourcePath.startsWith("contracts/openapi/")) return `openapi/${path.basename(sourcePath)}`;
    if (sourcePath.startsWith("contracts/jsonschema/v1/")) {
        return `schemas/${path.basename(sourcePath)}`;
    }
    return `examples/${path.basename(sourcePath)}`;
}

function stableJson(value) {
    return `${JSON.stringify(value, null, 2)}\n`;
}

function typeName(schemaPath) {
    return path
        .basename(schemaPath, ".schema.json")
        .split(/[^A-Za-z0-9]+/u)
        .filter(Boolean)
        .map((word) => `${word[0]?.toUpperCase() ?? ""}${word.slice(1)}`)
        .join("");
}

function symbolName(fileName) {
    // v1 keeps its historical bare symbol; a later major version carries a
    // V<n> suffix so v1 and v2 of one schema never collide.
    const version = /\.v([0-9]+)(?:\.schema)?\.json$/u.exec(fileName)?.[1];
    const base = fileName
        .replace(/\.v[0-9]+(?:\.schema)?\.json$/u, "")
        .split("_")
        .map((word, index) =>
            index === 0 ? word : `${word[0]?.toUpperCase() ?? ""}${word.slice(1)}`,
        )
        .join("");
    return version === undefined || version === "1" ? base : `${base}V${version}`;
}

// Collects every `$ref` string appearing anywhere in a parsed schema, however
// deeply nested (properties, items, allOf, $defs values, ...).
function collectRefs(node, refs) {
    if (Array.isArray(node)) {
        for (const item of node) collectRefs(item, refs);
        return;
    }
    if (node === null || typeof node !== "object") return;
    for (const [key, value] of Object.entries(node)) {
        if (key === "$ref" && typeof value === "string") refs.push(value);
        else collectRefs(value, refs);
    }
}

// A same-file ref ("#/$defs/X") is already resolved by compiling that file on
// its own. A whole-file ref ("other.schema.json", no fragment) names a type
// compile() already emits once for that file's own root schema. Only a ref
// that names another file AND points past its root ("other.schema.json#/$defs/X")
// needs help: nothing in the concatenated per-file output declares it.
function parseCrossFileDefRef(ref) {
    const hashIndex = ref.indexOf("#");
    if (hashIndex <= 0) return undefined;
    const file = ref.slice(0, hashIndex);
    const fragment = ref.slice(hashIndex + 1);
    if (!fragment.startsWith("/")) return undefined;
    const segments = fragment.split("/").filter(Boolean);
    if (segments.length === 0) return undefined;
    return { file, fragment: `/${segments.join("/")}`, name: segments[segments.length - 1] };
}

// Finds every cross-file $defs reference among `schemaFiles`, grouped by the
// file that owns the definition, sorted for deterministic output. Each
// (owner, fragment) pair is deduped so a definition referenced from several
// consumer files is still only compiled once.
function crossFileDefRefs(schemaFiles) {
    const owners = new Map(schemaFiles.map((file) => [path.basename(file.path), file]));
    const needed = new Map();
    for (const file of schemaFiles) {
        const refs = [];
        collectRefs(JSON.parse(file.contents), refs);
        for (const ref of refs) {
            const parsed = parseCrossFileDefRef(ref);
            if (parsed === undefined) continue;
            if (!owners.has(parsed.file)) {
                throw new Error(
                    `cross-file $ref "${ref}" in ${file.path} points at ${parsed.file}, which is not among the copied schema files`,
                );
            }
            needed.set(`${parsed.file}${parsed.fragment}`, parsed);
        }
    }
    return [...needed.values()].sort((left, right) =>
        `${left.file}${left.fragment}`.localeCompare(`${right.file}${right.fragment}`),
    );
}

// Removes exactly one top-level `interface <name> { ... }` declaration,
// found by parsing the compiled output as TypeScript (not by counting
// braces, which a `{` inside a generated string literal or comment would
// corrupt) — used to drop the synthetic bundle root after compiling;
// everything it pulled in transitively stays, only the wrapper itself is
// unwanted. Uses getStart(), not getFullStart(): the latter includes
// leading trivia, which can be a PRECEDING declaration's trailing
// same-line comment (TS attaches it to the next token) — that comment
// belongs to output we're keeping, not to the wrapper being removed.
export function stripInterfaceDeclaration(source, name) {
    const sourceFile = ts.createSourceFile("bundle.ts", source, ts.ScriptTarget.Latest, true);
    const target = sourceFile.statements.find(
        (statement) => ts.isInterfaceDeclaration(statement) && statement.name.text === name,
    );
    if (target === undefined) {
        throw new Error(`expected a synthetic "${name}" interface in the compiled bundle`);
    }
    return source.slice(0, target.getStart(sourceFile)) + source.slice(target.getEnd());
}

// Order-insensitive structural equality — two $defs objects built from
// independently-authored files that happen to be identical should compare
// equal regardless of which order their keys were written in.
function deepEqual(left, right) {
    if (left === right) return true;
    if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) {
        return false;
    }
    if (Array.isArray(left) !== Array.isArray(right)) return false;
    if (Array.isArray(left)) {
        return (
            left.length === right.length &&
            left.every((item, index) => deepEqual(item, right[index]))
        );
    }
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    return (
        leftKeys.length === rightKeys.length &&
        leftKeys.every((key, index) => key === rightKeys[index] && deepEqual(left[key], right[key]))
    );
}

// Inserts `value` at `key`, unless `key` is already present with different
// content — same-file $defs names never collide (they're one map), but two
// DIFFERENT owning files coincidentally sharing a bare $defs key (e.g. both
// defining their own "Metadata") would otherwise silently overwrite one
// with the other, or produce two incompatible `interface Metadata` blocks.
// Fail closed instead: this is a genuine, unrepresentable ambiguity in a
// flat TS module. Genuinely identical content (key order aside) merges
// silently — there's nothing ambiguous about two owners agreeing.
function insertUnique(target, key, value, context) {
    if (key in target && !deepEqual(target[key], value)) {
        throw new Error(`cross-file $defs name collision on "${key}" (${context})`);
    }
    target[key] = value;
}

// Schemas that are vendored (so the runtime validators and the copied OpenAPI
// document resolve every reference) but get no generated TypeScript type. Their
// types overlap with the v1 schemas already generated (duplicate names such as
// RenderPresentation / WindowOption), which the flat generated.ts cannot hold,
// and no web code consumes them (the mcp_read_* schemas add unresolved $defs
// names on top). Generating them needs a single-pass type
// bundle; that is separate work.
const TYPE_GENERATION_EXCLUDED = new Set([
    "context_fabric_answer_projection.v1.schema.json",
    "context_fabric_investigation_event.v1.schema.json",
    "context_fabric_investigation_result.v2.schema.json",
    "oauth_token_exchange_error.v1.schema.json",
    "token_exchange_response.v1.schema.json",
    "mcp_read_facts_request.v1.schema.json",
    "mcp_read_facts_response.v1.schema.json",
    "mcp_read_relationships_request.v1.schema.json",
    "mcp_read_relationships_response.v1.schema.json",
    "context_fabric_thread.v1.schema.json",
    "context_fabric_thread_list.v1.schema.json",
    // CHAOS-12280: its $defs Vector is referenced but not declared by the flat generator; web reads
    // the vectors in a test only, through a narrow type of its own.
    "context_fabric_canonical_id_vectors.v1.schema.json",
]);

async function dtoModule(schemaFiles, prettierOptions) {
    const sourceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "acr-contract-types-"));
    try {
        for (const schema of schemaFiles) {
            fs.writeFileSync(path.join(sourceRoot, path.basename(schema.path)), schema.contents, {
                flag: "wx",
            });
        }
        const declarations = [];
        for (const schema of schemaFiles) {
            declarations.push(
                await compile(JSON.parse(schema.contents), typeName(schema.path), {
                    bannerComment: "",
                    cwd: sourceRoot,
                    declareExternallyReferenced: false,
                    format: false,
                    strictIndexSignatures: true,
                    unknownAny: false,
                }),
            );
        }
        const owners = new Map(
            schemaFiles.map((file) => [path.basename(file.path), JSON.parse(file.contents)]),
        );
        const entries = crossFileDefRefs(schemaFiles);
        if (entries.length > 0) {
            // Every owning file's $defs merged into ONE dict, and every needed
            // definition exposed as ONE property, compiled in a SINGLE pass —
            // not one compile per owner. json-schema-to-typescript's own
            // hoisting dedupes a dependency shared across owners within one
            // compile() call; separate per-owner calls can't (a type reachable
            // from two owners would get independently, redundantly declared by
            // each, which either silently duplicates or — if the two owners
            // disagree on that name's shape — breaks the build).
            const mergedDefs = {};
            const neededOwners = [...new Set(entries.map((entry) => entry.file))].sort();
            for (const file of neededOwners) {
                for (const [key, value] of Object.entries(owners.get(file).$defs ?? {})) {
                    insertUnique(mergedDefs, key, value, `$defs in ${file}`);
                }
            }
            // A $ref into the wrapper's own (now-merged) $defs — not the raw
            // resolved definition inlined directly — so compile() reliably
            // hoists a separate named declaration for every target, including
            // bare scalar $defs entries (an inlined scalar has nothing to
            // hoist a name for, and would otherwise leave the consuming
            // file's reference to it dangling).
            const properties = {};
            for (const entry of entries) {
                insertUnique(
                    properties,
                    entry.name,
                    { $ref: `#${entry.fragment}` },
                    `cross-file ref target in ${entry.file}`,
                );
            }
            const bundleName = "AcrCrossFileDefsBundle";
            const wrapper = {
                $schema: owners.get(neededOwners[0]).$schema,
                $defs: mergedDefs,
                type: "object",
                additionalProperties: false,
                required: Object.keys(properties).sort(),
                properties,
            };
            const bundle = await compile(wrapper, bundleName, {
                bannerComment: "",
                cwd: sourceRoot,
                declareExternallyReferenced: true,
                format: false,
                strictIndexSignatures: true,
                unknownAny: false,
            });
            declarations.push(stripInterfaceDeclaration(bundle, bundleName));
        }
        return format(declarations.join("\n").replace(/\bany\b/gu, "unknown"), prettierOptions);
    } finally {
        fs.rmSync(sourceRoot, { force: true, recursive: true });
    }
}

async function validatorModule(schemaFiles, exampleFiles, prettierOptions) {
    const schemaImports = schemaFiles
        .map(
            (file) =>
                `import ${symbolName(path.basename(file.path))}Schema from "./contracts/schemas/${path.basename(file.path)}";`,
        )
        .join("\n");
    const exampleImports = exampleFiles
        .map(
            (file) =>
                `import ${symbolName(path.basename(file.path))}Example from "./contracts/examples/${path.basename(file.path)}";`,
        )
        .join("\n");
    const schemaEntries = schemaFiles
        .map(
            (file) =>
                `    ${symbolName(path.basename(file.path))}: ${symbolName(path.basename(file.path))}Schema,`,
        )
        .join("\n");
    const schemaFileEntries = schemaFiles
        .map(
            (file) =>
                `    "${path.basename(file.path)}": ${symbolName(path.basename(file.path))}Schema,`,
        )
        .join("\n");
    const exampleEntries = exampleFiles
        .map((file) => {
            const schema = file.path.replace("contracts/examples/v1/", "").replace("_full", "");
            const schemaFile = schema.replace(/\.json$/u, ".schema.json");
            return `    { schema: "${schemaFile}", value: ${symbolName(path.basename(file.path))}Example },`;
        })
        .join("\n");
    return format(
        `import Ajv2020 from "ajv/dist/2020";\nimport addFormats from "ajv-formats";\n${schemaImports}\n${exampleImports}\n\nexport const acrSchemas = {\n${schemaEntries}\n};\n\nconst acrSchemaFiles = {\n${schemaFileEntries}\n};\n\nexport const acrExamples = [\n${exampleEntries}\n] as const;\n\nconst ajv = new Ajv2020({\n    allErrors: true,\n    strictRequired: false,\n    strictSchema: true,\n    strictTypes: false,\n});\naddFormats(ajv);\n// Annotation only: acr lists the documented members of an open vocabulary here and a client must tolerate others.\najv.addKeyword({ keyword: "x-documented-values", schemaType: "array" });\nfor (const [schemaName, schema] of Object.entries(acrSchemaFiles)) ajv.addSchema(schema, schemaName);\n\ntype ValidationResult = {\n    readonly valid: boolean;\n    readonly errors: readonly string[];\n};\n\nexport function validateAcrContract(schema: string, value: unknown): ValidationResult {\n    const validator = ajv.getSchema(schema);\n    if (validator === undefined) return { valid: false, errors: ["schema is unavailable"] };\n    if (validator(value)) return { valid: true, errors: [] };\n    return {\n        valid: false,\n        errors: (validator.errors ?? []).map((error) => \`\${error.instancePath} \${error.message ?? error.keyword}\`),\n    };\n}\n`,
        prettierOptions,
    );
}

const requireFromScripts = createRequire(import.meta.url);

/**
 * The validators that ship to the browser (CHAOS-11956, CHAOS-11958), by export name. Ask Dev reads these bodies
 * in the browser, where production CSP has no 'unsafe-eval', so the runtime Ajv of `contracts.ts`
 * (it compiles with `new Function`) cannot run there. Ajv standalone generates their code here,
 * from the vendored schemas, with the options of `contracts.ts`: no hand-written second
 * implementation, and `acr:contracts:check` fails on any drift.
 */
/**
 * The investigation event schema with its `result` payload checked only as an object (CHAOS-12104,
 * option (c)): the envelope of every event, `error.v1` included, exactly as vendored. A `result`
 * terminal is checked again against the full schema before it is used. Derived here from the
 * vendored schema, never hand-written, so it moves with the pin.
 */
const ENVELOPE_SCHEMA = "context_fabric_investigation_event.v1.envelope.schema.json";
const DERIVED_SCHEMAS = Object.freeze({
    [ENVELOPE_SCHEMA]: {
        from: "context_fabric_investigation_event.v1.schema.json",
        derive(schema) {
            const envelope = structuredClone(schema);
            envelope.$id = schema.$id.replace(/\.schema\.json$/u, ".envelope.schema.json");
            if (envelope.properties?.result === undefined) {
                throw new Error("the investigation event schema has no result property");
            }
            envelope.properties.result = { type: "object" };
            return envelope;
        },
    },
});

const STANDALONE_MODULES = Object.freeze({
    threadValidators: Object.freeze({
        validateThread: "context_fabric_thread.v1.schema.json",
        validateThreadList: "context_fabric_thread_list.v1.schema.json",
        // CHAOS-11958: the feedback body (GET and POST …/investigations/feedback/{result_id}).
        validateResultFeedback: "context_fabric_result_feedback.v1.schema.json",
        // CHAOS-12105: the expanded evidence body (GET …/agent-context/evidence/{ref}).
        validateExpandedEvidence: "expanded_evidence.v1.schema.json",
    }),
    // CHAOS-12104 (T14a), the lead's option (c): the browser transport's small checks, imported
    // with the transport. Every progress event is checked here at once, never waiting on the full
    // result schemas.
    streamEnvelopeValidators: Object.freeze({
        validateInvestigationEventEnvelope: ENVELOPE_SCHEMA,
        validateSubmissionStatus: "context_fabric_submission_status.v1.schema.json",
        validateErrorEnvelope: "error.v1.schema.json",
    }),
    // The full result schemas (~207 KB gzip once minified): loaded from the submit or the replay on,
    // in parallel with the call, and awaited only by the `result` terminal and the replay.
    streamValidators: Object.freeze({
        validateInvestigationEvent: "context_fabric_investigation_event.v1.schema.json",
        validateInvestigationResultV1: "context_fabric_investigation_result.v1.schema.json",
        validateInvestigationResultV2: "context_fabric_investigation_result.v2.schema.json",
    }),
});

// Standalone code reaches Ajv's runtime helpers with `require`; the browser module imports them.
// A CommonJS namespace differs between bundlers and Node (Node puts module.exports on `default`),
// so `exportsOf` returns module.exports in both.
const STANDALONE_HEADER = `// Generated by scripts/acr-contract-artifacts.mjs from the vendored ACR schemas with Ajv standalone.
// Do not edit: \`pnpm acr:contracts:check\` fails on any change. No eval or Function at runtime
// (production CSP has no 'unsafe-eval'; CHAOS-11956).
const exportsOf = (namespace) =>
    namespace.default !== undefined && namespace.default !== null && namespace.default.__esModule === true
        ? namespace.default
        : namespace;
`;

async function standaloneValidatorModule(moduleName, schemaFiles, prettierOptions) {
    const Ajv2020 = requireFromScripts("ajv/dist/2020").default;
    const addFormats = requireFromScripts("ajv-formats").default;
    const standaloneCode = requireFromScripts("ajv/dist/standalone").default;
    const ajv = new Ajv2020({
        allErrors: true,
        strictRequired: false,
        strictSchema: true,
        strictTypes: false,
        code: { source: true, esm: true },
    });
    addFormats(ajv);
    ajv.addKeyword({ keyword: "x-documented-values", schemaType: "array" });
    const schemas = new Map(
        schemaFiles.map((file) => [path.basename(file.path), JSON.parse(file.contents)]),
    );
    for (const [name, schema] of schemas) ajv.addSchema(schema, name);
    for (const [name, derived] of Object.entries(DERIVED_SCHEMAS)) {
        if (schemas.has(derived.from))
            ajv.addSchema(derived.derive(schemas.get(derived.from)), name);
    }
    const code = standaloneCode(ajv, presentValidators(moduleName, schemaFiles));
    const imports = [];
    const body = code.replace(
        /const (\w+) = require\("([^"]+)"\)((?:\.\w+|\["[^"]+"\])*);/gu,
        (_, name, moduleName, access) => {
            const alias = `standaloneModule${String(imports.length)}`;
            imports.push(`import * as ${alias} from "${moduleName}";`);
            return `const ${name} = exportsOf(${alias})${access};`;
        },
    );
    if (/\brequire\(|new Function|\beval\(/u.test(body)) {
        throw new Error(
            "standalone validator code must import its helpers and never evaluate code",
        );
    }
    const source = `${imports.join("\n")}\n${STANDALONE_HEADER}${body.replace(/^"use strict";/u, "")}\n`;
    return format(source, { ...prettierOptions, parser: "babel" });
}

// The validators whose schema is in this source set (a partial set, as in the generator's own
// tests, gets only those; the pinned ACR set has them all, and `check` compares the whole file).
function presentValidators(moduleName, schemaFiles) {
    const present = new Set(schemaFiles.map((file) => path.basename(file.path)));
    for (const [name, derived] of Object.entries(DERIVED_SCHEMAS)) {
        if (present.has(derived.from)) present.add(name);
    }
    return Object.fromEntries(
        Object.entries(STANDALONE_MODULES[moduleName]).filter(([, schema]) => present.has(schema)),
    );
}

function standaloneDeclarations(moduleName, schemaFiles) {
    return `// Generated with ${moduleName}.js (scripts/acr-contract-artifacts.mjs). Do not edit.
${Object.keys(presentValidators(moduleName, schemaFiles))
    .map((name) => `export declare function ${name}(value: unknown): boolean;`)
    .join("\n")}
`;
}

// Built, not committed (CHAOS-15217): scripts/generate-stream-validators.mjs writes them.
export const BUILT_STANDALONE_MODULES = Object.freeze(["streamValidators"]);

/** Each standalone module and its declarations, by artifact path. */
export async function standaloneArtifacts(schemaFiles, prettierOptions, moduleNames) {
    const artifacts = {};
    for (const moduleName of moduleNames ??
        Object.keys(STANDALONE_MODULES).filter(
            (name) => !BUILT_STANDALONE_MODULES.includes(name),
        )) {
        artifacts[`../${moduleName}.js`] = await standaloneValidatorModule(
            moduleName,
            schemaFiles,
            prettierOptions,
        );
        artifacts[`../${moduleName}.d.ts`] = await format(
            standaloneDeclarations(moduleName, schemaFiles),
            prettierOptions,
        );
    }
    return artifacts;
}

export async function expectedArtifacts({ sourceCommit, sourceFiles, prettierOptions }) {
    const schemaFiles = sourceFiles
        .filter((file) => file.path.startsWith("contracts/jsonschema/"))
        .sort((left, right) => left.path.localeCompare(right.path));
    const exampleFiles = sourceFiles.filter((file) => file.path.startsWith("contracts/examples/"));
    const rawArtifacts = Object.fromEntries(
        sourceFiles.map((file) => [artifactPath(file.path), file.contents]),
    );
    const manifest = {
        source_commit: sourceCommit,
        files: sourceFiles.map((file) => ({
            path: artifactPath(file.path),
            sha256: sha256(file.contents),
        })),
    };
    return {
        ...rawArtifacts,
        "manifest.json": stableJson(manifest),
        "../contracts.ts": await validatorModule(schemaFiles, exampleFiles, prettierOptions),
        ...(await standaloneArtifacts(schemaFiles, prettierOptions)),
        "../generated.ts": await dtoModule(
            schemaFiles.filter((file) => !TYPE_GENERATION_EXCLUDED.has(path.basename(file.path))),
            prettierOptions,
        ),
    };
}
