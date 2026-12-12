import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
    readFileSync,
    mkdtempSync,
    mkdirSync,
    writeFileSync,
    rmSync,
    copyFileSync,
    cpSync,
    lstatSync,
    readdirSync,
    symlinkSync,
} from "node:fs";
import { resolve, join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import {
    runGate,
    checkContractInputsPresent,
    loadReferencedSchemaDocuments,
    type EndpointProfileDoc,
    type EndpointProfileRow,
    type GateInputs,
} from "../gate_web_auth_profiles";
import {
    CACHE_SYMBOLS,
    ENTITLEMENT_SYMBOLS,
    GUARD_SYMBOLS,
    RESOLVER_SYMBOLS,
    verifyEntitlementSymbols,
    verifyGuardSymbols,
    discoverRoutes,
    discoverServerActionFiles,
    type RouteRecord,
    type ServerActionRecord,
} from "../discover_web_routes";

const WEB_ROOT = resolve(__dirname, "../..");

// Discovery builds a TypeScript program per call; under coverage that exceeds 5 s.
vi.setConfig({ testTimeout: 60_000 });

// SELF-CONTAINED schema fixtures, deliberately not the real ops-owned files.
//
// These unit tests run in the `unit` job, which has no sparse checkout of the
// ops contracts -- reading the real files here would either fail there or, if
// resolved through some sibling-checkout path, pass on a contract nobody
// named. That fallback is precisely what this gate just deleted, and on the
// acr side it is exactly why a CI failure never reproduced locally. The real
// contract is exercised by the gate step in CI, which supplies it explicitly.
//
// They mirror the SHAPE that matters for these cases: a closed row object so
// a misspelled field is caught, and a declared type on primary_validator so a
// wrong type is caught.
const FIXTURE_PROFILE_SCHEMA = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: {
        rows: {
            type: "array",
            items: {
                type: "object",
                additionalProperties: false,
                properties: {
                    id: { type: "string" },
                    surface_kind: { type: "string" },
                    method: { type: ["string", "null"] },
                    route: { type: ["string", "null"] },
                    service: { type: "string" },
                    source: { type: "object" },
                    classification: { type: "string" },
                    public_rationale: { type: ["string", "null"] },
                    accepted_credential_classes: { type: "array" },
                    primary_validator: { type: ["object", "null"] },
                    gaps: { type: "array" },
                },
            },
        },
    },
} as const;

const FIXTURE_CREDENTIAL_CLASS_SCHEMA = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    required: ["classes"],
    properties: {
        classes: {
            type: "array",
            items: {
                type: "object",
                required: ["class_id", "issuer", "validator"],
                properties: {
                    class_id: { type: "string" },
                    issuer: { type: "string" },
                    validator: { type: "string" },
                },
            },
        },
    },
} as const;

/**
 * A minimal, individually valid two-row baseline (one rest row, one
 * server_action row) plus matching discovery, so every seeded-violation test
 * below mutates exactly ONE thing away from a state the gate accepts. If the
 * baseline itself failed, every "seed X, expect X" test downstream would be
 * meaningless -- it is asserted clean first.
 */
// Advisory fields set, except entitlement_requirement: the fixture surfaces
// carry a not_reachable call-walk verdict, the only proof that lets it stay absent.
const FIXTURE_ADVISORY = {
    action: "fixture action",
    resource_resolver: "fixture resolver",
    current_state_cache_behavior: "fixture cache",
    disclosure_behavior: "fixture disclosure",
    token_shape: { token_type: "auth_js_browser_session" },
};

function baseline(): {
    doc: EndpointProfileDoc;
    routes: RouteRecord[];
    actions: ServerActionRecord[];
    sources: Record<string, string>;
} {
    const restRow: EndpointProfileRow = {
        id: "GET /api/example [dev-health-web]",
        surface_kind: "rest",
        method: "GET",
        route: "/api/example",
        service: "dev-health-web",
        source: { file: "src/app/api/example/route.ts", line: 3 },
        classification: "protected",
        public_rationale: null,
        accepted_credential_classes: ["auth_js_browser_session"],
        primary_validator: {
            description: "getSessionContext() rejects on no session.",
            anchor: { path: "fixture/example_route.ts", line: 1, line_end: 1 },
        },
        ...FIXTURE_ADVISORY,
        gaps: [],
    };
    const actionRow: EndpointProfileRow = {
        id: "server_action:fixture/actions.ts#doThing",
        surface_kind: "server_action",
        method: null,
        route: null,
        service: "dev-health-web",
        source: { file: "fixture/actions.ts", line: 5 },
        classification: "protected",
        public_rationale: null,
        accepted_credential_classes: ["auth_js_browser_session"],
        primary_validator: {
            description: "getSessionContext() rejects on no session.",
            anchor: { path: "fixture/actions.ts", line: 2, line_end: 2 },
        },
        ...FIXTURE_ADVISORY,
        gaps: [],
    };
    const doc: EndpointProfileDoc = {
        schema_version: "endpoint-profile.v1",
        generated_at: "2026-09-01T00:00:00Z",
        source_commit: "0000000000000000000000000000000000000000",
        credential_class_source: "contracts/auth/v1/credential-classes.json",
        rows: [restRow, actionRow],
    };
    const routes: RouteRecord[] = [
        {
            method: "GET",
            route: "/api/example",
            file: "src/app/api/example/route.ts",
            line: 3,
            entitlement: "not_reachable",
        },
    ];
    const actions: ServerActionRecord[] = [
        {
            id: "server_action:fixture/actions.ts#doThing",
            file: "fixture/actions.ts",
            exportName: "doThing",
            line: 5,
            entitlement: "not_reachable",
        },
    ];
    const sources: Record<string, string> = {
        "fixture/example_route.ts": "    await getSessionContext();\n",
        "fixture/actions.ts":
            "export async function doThing() {\n    const { token } = await getSessionContext();\n    return token;\n}\n",
    };
    return { doc, routes, actions, sources };
}

function makeInputs(
    b: ReturnType<typeof baseline>,
    overrides: Partial<GateInputs> = {},
): GateInputs {
    return {
        discoveredRoutes: b.routes,
        discoveredActions: b.actions,
        doc: b.doc,
        credentialClasses: ["auth_js_browser_session", "ops_access_token_hs256"],
        // Fixture inputs default to null: these unit tests exercise the
        // hand-rolled rules, and full schema validation is covered against
        // the REAL ops schema in the "real repo state" block below plus the
        // dedicated schema-validation tests. null means "skipped", which the
        // gate reports rather than silently treating as passed.
        schemaDocument: null,
        credentialClassesDocument: null,
        credentialClassesSchemaDocument: null,
        // Mirrors endpoint-profile.schema.json's live $defs.endpointProfile
        // .properties.service.enum as of this pass; a real run reads it from
        // the schema (loadServiceVocabulary), never hardcodes it.
        serviceVocabulary: [
            "dev-health-ops-api",
            "dev-health-ops-billing-edge",
            "dev-health-web",
            "dev-health-acr-api",
            "dev-health-acr-mcp",
        ],
        readSource: (path, line, lineEnd) => {
            const text = b.sources[path];
            if (!text) return null;
            const lines = text.split("\n");
            return lines.slice(Math.max(0, line - 1), lineEnd).join("\n");
        },
        ...overrides,
    };
}

describe("gate_web_auth_profiles: baseline", () => {
    it("accepts the minimal valid fixture with zero violations", () => {
        const b = baseline();
        const violations = runGate(makeInputs(b));
        expect(violations).toEqual([]);
    });
});

describe("gate_web_auth_profiles: reachable_validators flags", () => {
    const withEntry = (entry: Record<string, unknown>) => {
        const b = baseline();
        (b.doc.rows[0] as EndpointProfileRow).reachable_validators = [
            {
                description: "proxy.ts's session gate also runs ahead.",
                anchor: null,
                is_intended_validator: false,
                ...entry,
            },
        ];
        return b;
    };
    const flagViolations = (entry: Record<string, unknown>) =>
        runGate(makeInputs(withEntry(entry))).filter((v) => v.rule === "reachable_validator_flags");

    it("accepts an earlier auth gate and a foreign-class validator", () => {
        expect(flagViolations({ earlier_auth_gate: true, foreign_class_validator: false })).toEqual(
            [],
        );
        expect(flagViolations({ earlier_auth_gate: false, foreign_class_validator: true })).toEqual(
            [],
        );
    });

    it("accepts both false on the intended validator", () => {
        expect(
            flagViolations({
                is_intended_validator: true,
                earlier_auth_gate: false,
                foreign_class_validator: false,
            }),
        ).toEqual([]);
    });

    it("fails the retired reachable_but_not_owner key", () => {
        const v = flagViolations({
            earlier_auth_gate: true,
            foreign_class_validator: false,
            reachable_but_not_owner: true,
        });
        expect(v.some((x) => x.detail.includes("retired key"))).toBe(true);
    });

    it.each(["earlier_auth_gate", "foreign_class_validator"])("fails a missing %s", (missing) => {
        const entry: Record<string, unknown> = {
            earlier_auth_gate: true,
            foreign_class_validator: false,
        };
        delete entry[missing];
        expect(flagViolations(entry).some((x) => x.detail.includes(missing))).toBe(true);
    });

    it("fails a non-boolean flag", () => {
        const v = flagViolations({ earlier_auth_gate: "true", foreign_class_validator: false });
        expect(v.some((x) => x.detail.includes("must be a boolean"))).toBe(true);
    });

    it("fails both flags true", () => {
        const v = flagViolations({ earlier_auth_gate: true, foreign_class_validator: true });
        expect(v.some((x) => x.detail.includes("sets both"))).toBe(true);
    });

    it("fails both flags false on a non-intended validator", () => {
        const v = flagViolations({ earlier_auth_gate: false, foreign_class_validator: false });
        expect(v.some((x) => x.detail.includes("not the intended validator"))).toBe(true);
    });

    it("the real inventory holds the rule: 182 entries, each an earlier auth gate", () => {
        const doc = JSON.parse(
            readFileSync(resolve(WEB_ROOT, "contracts/auth/v1/endpoint-profiles.web.json"), "utf8"),
        ) as { rows: { reachable_validators?: Record<string, unknown>[] }[] };
        const entries = doc.rows.flatMap((r) => r.reachable_validators ?? []);
        expect(entries.length).toBe(182);
        for (const e of entries) {
            expect(e.earlier_auth_gate).toBe(true);
            expect(e.foreign_class_validator).toBe(false);
            expect("reachable_but_not_owner" in e).toBe(false);
        }
    });
});

describe("gate_web_auth_profiles: each failure class fires on a seeded violation", () => {
    // --- merge-gate fixes: three classes this gate accepted before -------
    //
    // Each was EXECUTED against the real inventory and the real ops contract
    // before it was fixed, and each returned
    // "PASS: 18 routes + 150 server actions, 0 violations."

    it("schema_violation: a row field with the wrong type fails full schema validation", () => {
        // Before: this gate hand-rolled its top-level checks and validated no
        // ROW against the schema at all, so primary_validator: 17 passed on
        // all 168 rows. That is the same defect ops's own first review round
        // found and fixed, and acr fixed after it; web inherited the design
        // and not the fix.
        const b = baseline();
        const doc = structuredClone(b.doc) as EndpointProfileDoc;
        (doc.rows[0] as Record<string, unknown>).primary_validator = 17;
        const violations = runGate(makeInputs(b, { doc, schemaDocument: FIXTURE_PROFILE_SCHEMA }));
        expect(
            violations.some(
                (v) => v.rule === "schema_violation" && v.detail.includes("primary_validator"),
            ),
        ).toBe(true);
    });

    it("schema_violation: a misspelled row field fails additionalProperties:false", () => {
        const b = baseline();
        const doc = structuredClone(b.doc) as EndpointProfileDoc;
        (doc.rows[0] as Record<string, unknown>).primary_validtor = "misspelled";
        const violations = runGate(makeInputs(b, { doc, schemaDocument: FIXTURE_PROFILE_SCHEMA }));
        expect(
            violations.some(
                (v) =>
                    v.rule === "schema_violation" &&
                    v.detail.includes("must NOT have additional properties"),
            ),
        ).toBe(true);
    });

    it("closed_vocabulary: credential classes stripped to ids only fail their own schema", () => {
        // Before: the credential-class document was reduced to a list of ids
        // and never validated, so a vocabulary whose entries had lost their
        // issuer, validator, lifecycle authority and allowed route set still
        // passed. "Closed vocabulary" then means a closed set of ids, not the
        // guarantee the inventory cites.
        const b = baseline();
        const violations = runGate(
            makeInputs(b, {
                credentialClassesDocument: {
                    classes: [{ class_id: "auth_js_browser_session" }],
                },
                credentialClassesSchemaDocument: FIXTURE_CREDENTIAL_CLASS_SCHEMA,
            }),
        );
        expect(violations.some((v) => v.rule === "closed_vocabulary")).toBe(true);
    });

    it("closed_vocabulary: a duplicate class_id is rejected", () => {
        // JSON Schema cannot express uniqueness of a field ACROSS objects in
        // an array -- uniqueItems compares whole items, and two entries
        // differing in any other field are already "unique" -- so this has to
        // be a gate rule.
        const b = baseline();
        const violations = runGate(
            makeInputs(b, {
                credentialClassesDocument: {
                    classes: [
                        { class_id: "auth_js_browser_session", issuer: "a" },
                        { class_id: "auth_js_browser_session", issuer: "b" },
                    ],
                },
            }),
        );
        expect(
            violations.some(
                (v) =>
                    v.rule === "closed_vocabulary" &&
                    v.detail.includes("auth_js_browser_session") &&
                    v.detail.includes("2 times"),
            ),
        ).toBe(true);
    });

    it("a schema that cannot be compiled is reported, never treated as no violations", () => {
        // A validator that cannot run must say so. Returning [] here would be
        // the exact shape of defect this gate exists to catch.
        const b = baseline();
        const violations = runGate(
            makeInputs(b, { schemaDocument: { type: "not-a-real-json-schema-type" } }),
        );
        expect(violations.some((v) => v.detail.includes("NOTHING was validated against it"))).toBe(
            true,
        );
    });

    it("unowned_surface: a discovered action with no row fails", () => {
        const b = baseline();
        b.actions.push({
            id: "server_action:fixture/actions.ts#orphanAction",
            file: "fixture/actions.ts",
            exportName: "orphanAction",
            line: 20,
        });
        const violations = runGate(makeInputs(b));
        expect(
            violations.some((v) => v.rule === "unowned_surface" && v.id?.includes("orphanAction")),
        ).toBe(true);
    });

    it("stale_row: a row whose id discovery no longer produces fails", () => {
        const b = baseline();
        b.actions = []; // "doThing" no longer discovered in source
        const violations = runGate(makeInputs(b));
        expect(
            violations.some(
                (v) =>
                    v.rule === "stale_row" && v.id === "server_action:fixture/actions.ts#doThing",
            ),
        ).toBe(true);
    });

    it("duplicate_id: two rows sharing an id fails", () => {
        const b = baseline();
        b.doc.rows.push({ ...b.doc.rows[1] });
        const violations = runGate(makeInputs(b));
        expect(violations.some((v) => v.rule === "duplicate_id")).toBe(true);
    });

    it("closed_vocabulary: an accepted_credential_classes value outside the closed list fails", () => {
        const b = baseline();
        b.doc.rows[1].accepted_credential_classes = ["not_a_real_credential_class"];
        const violations = runGate(makeInputs(b));
        expect(violations.some((v) => v.rule === "closed_vocabulary")).toBe(true);
    });

    it("closed_vocabulary: an unknown surface_kind fails", () => {
        const b = baseline();
        (b.doc.rows[1] as EndpointProfileRow).surface_kind = "smoke_signal";
        const violations = runGate(makeInputs(b));
        expect(violations.some((v) => v.rule === "closed_vocabulary")).toBe(true);
    });

    it("closed_vocabulary: an unknown service fails", () => {
        const b = baseline();
        (b.doc.rows[1] as EndpointProfileRow).service = "dev-health-carrier-pigeon";
        const violations = runGate(makeInputs(b));
        expect(violations.some((v) => v.rule === "closed_vocabulary")).toBe(true);
    });

    it("closed_vocabulary: a service value added to the live schema's enum IS accepted (not hardcoded)", () => {
        const b = baseline();
        (b.doc.rows[1] as EndpointProfileRow).service = "dev-health-new-service";
        const violations = runGate(
            makeInputs(b, {
                serviceVocabulary: [
                    "dev-health-ops-api",
                    "dev-health-ops-billing-edge",
                    "dev-health-web",
                    "dev-health-acr-api",
                    "dev-health-acr-mcp",
                    "dev-health-new-service",
                ],
            }),
        );
        expect(violations.filter((v) => v.rule === "closed_vocabulary")).toEqual([]);
    });

    it("closed_vocabulary: service check is an honest skip when serviceVocabulary is unavailable (null)", () => {
        const b = baseline();
        (b.doc.rows[1] as EndpointProfileRow).service = "dev-health-carrier-pigeon";
        const violations = runGate(makeInputs(b, { serviceVocabulary: null }));
        expect(violations.filter((v) => v.rule === "closed_vocabulary")).toEqual([]);
    });

    it("anchor_drift: a row.source pointing at the wrong line fails", () => {
        const b = baseline();
        b.doc.rows[1].source = { file: "fixture/actions.ts", line: 999 };
        const violations = runGate(makeInputs(b));
        expect(violations.some((v) => v.rule === "anchor_drift")).toBe(true);
    });

    describe("anchor_stale: an anchored file must still contain its marker in the anchored range", () => {
        const withProxyAnchor = (src: string, line: number, lineEnd: number) => {
            const b = baseline();
            b.sources["src/proxy.ts"] = src;
            (b.doc.rows[0] as EndpointProfileRow).reachable_validators = [
                {
                    description: "proxy.ts's session gate also runs ahead.",
                    anchor: { path: "src/proxy.ts", line, line_end: lineEnd },
                    earlier_auth_gate: true,
                    foreign_class_validator: false,
                    is_intended_validator: false,
                },
            ];
            return b;
        };
        const proxySrc = (gateAtLine: number) =>
            Array.from({ length: 30 }, (_, i) =>
                i + 1 === gateAtLine
                    ? "    if (!isPublicPath(pathname)) {"
                    : i + 1 === gateAtLine + 1
                      ? "        const bounded = await boundedProxyAuth();"
                      : "    // filler",
            ).join("\n");
        const rootBranchSrc = Array.from({ length: 30 }, (_, i) =>
            i + 1 === 7
                ? '    if (pathname === "/") {'
                : i + 1 === 8
                  ? "        const bounded = await boundedProxyAuth();"
                  : i + 1 === 20
                    ? "    if (!isPublicPath(pathname)) {"
                    : i + 1 === 21
                      ? "        const bounded = await boundedProxyAuth();"
                      : "    // filler",
        ).join("\n");

        it("fails when the anchor sits on the root branch's boundedProxyAuth, not the non-public branch", () => {
            const b = withProxyAnchor(rootBranchSrc, 6, 10);
            const violations = runGate(makeInputs(b));
            expect(violations.some((v) => v.rule === "anchor_stale")).toBe(true);
        });

        it("fails when the anchor spans both branches", () => {
            const b = withProxyAnchor(rootBranchSrc, 6, 22);
            const violations = runGate(makeInputs(b));
            expect(violations.some((v) => v.rule === "anchor_stale")).toBe(true);
        });

        it("passes when the anchor covers the non-public branch of the same source", () => {
            const b = withProxyAnchor(rootBranchSrc, 20, 22);
            const violations = runGate(makeInputs(b));
            expect(violations.filter((v) => v.rule === "anchor_stale")).toEqual([]);
        });

        it("fails when a src/proxy.ts anchor range no longer holds boundedProxyAuth(", () => {
            const b = withProxyAnchor(proxySrc(20), 5, 10);
            const violations = runGate(makeInputs(b));
            expect(violations.some((v) => v.rule === "anchor_stale")).toBe(true);
        });

        it.each(["./src/proxy.ts", "src/./proxy.ts", "src//proxy.ts", "src/x/../proxy.ts"])(
            "fails for the path alias %s on a stale range",
            (alias) => {
                const b = withProxyAnchor(proxySrc(20), 5, 10);
                const anchor = (b.doc.rows[0] as EndpointProfileRow).reachable_validators as {
                    anchor: { path: string };
                }[];
                anchor[0].anchor.path = alias;
                b.sources[alias] = b.sources["src/proxy.ts"];
                const violations = runGate(makeInputs(b));
                expect(violations.some((v) => v.rule === "anchor_stale")).toBe(true);
            },
        );

        it("fails when the anchored file is unreadable", () => {
            const b = withProxyAnchor(proxySrc(7), 5, 10);
            delete b.sources["src/proxy.ts"];
            const violations = runGate(makeInputs(b));
            expect(violations.some((v) => v.rule === "anchor_stale")).toBe(true);
        });

        it("passes when the range holds the non-public branch and boundedProxyAuth(", () => {
            const b = withProxyAnchor(proxySrc(7), 5, 10);
            const violations = runGate(makeInputs(b));
            expect(violations.filter((v) => v.rule === "anchor_stale")).toEqual([]);
        });
    });

    it("schema_violation: a stray top-level document key fails (schema's additionalProperties:false)", () => {
        const b = baseline();
        (b.doc as unknown as Record<string, unknown>).unexpected_field = "surprise";
        const violations = runGate(makeInputs(b));
        expect(
            violations.some(
                (v) => v.rule === "schema_violation" && v.detail.includes("unexpected_field"),
            ),
        ).toBe(true);
    });

    it("schema_violation: a row missing a required field fails", () => {
        const b = baseline();
        delete (b.doc.rows[1] as unknown as Record<string, unknown>).classification;
        const violations = runGate(makeInputs(b));
        expect(
            violations.some(
                (v) => v.rule === "schema_violation" && v.detail.includes("classification"),
            ),
        ).toBe(true);
    });

    it('unstated_null: classification "public" with no public_rationale fails', () => {
        const b = baseline();
        b.doc.rows[1].classification = "public";
        b.doc.rows[1].public_rationale = null;
        const violations = runGate(makeInputs(b));
        expect(violations.some((v) => v.rule === "unstated_null")).toBe(true);
    });

    it("unstated_null: protected row with primary_validator: null and no explanatory gaps entry fails", () => {
        const b = baseline();
        b.doc.rows[1].primary_validator = null;
        b.doc.rows[1].gaps = [];
        const violations = runGate(makeInputs(b));
        expect(violations.some((v) => v.rule === "unstated_null")).toBe(true);
    });

    it("unstated_null: protected row with primary_validator: null IS accepted when gaps discloses it", () => {
        const b = baseline();
        b.doc.rows[1].primary_validator = null;
        b.doc.rows[1].gaps = [
            "primary_validator: null -- no rejecting validator exists in this action's own call chain.",
        ];
        const violations = runGate(makeInputs(b));
        expect(violations.filter((v) => v.rule === "unstated_null")).toEqual([]);
    });

    describe("unstated_null: advisory fields (absent = not applicable, null = undetermined)", () => {
        const advisory = [
            "action",
            "resource_resolver",
            "current_state_cache_behavior",
            "entitlement_requirement",
            "disclosure_behavior",
            "token_shape",
        ] as const;
        const advisoryViolations = (
            field: string,
            value: unknown,
            gaps: unknown[],
            present = true,
        ) => {
            const b = baseline();
            const row = b.doc.rows[1] as Record<string, unknown>;
            for (const f of advisory) delete row[f];
            if (present) row[field] = value;
            row.gaps = gaps;
            return runGate(makeInputs(b)).filter(
                (v) => v.rule === "unstated_null" && v.detail.includes(field),
            );
        };

        for (const field of advisory) {
            it(`${field}: null with no gaps entry fails`, () => {
                expect(advisoryViolations(field, null, [])).toHaveLength(1);
            });
            it(`${field}: null with a gaps entry starting "${field}:" passes`, () => {
                expect(
                    advisoryViolations(field, null, [
                        `${field}: searched src/x.ts; not determined.`,
                    ]),
                ).toEqual([]);
            });
            it(`${field}: absent passes`, () => {
                expect(advisoryViolations(field, undefined, [], false)).toEqual([]);
            });
        }

        it("a gaps entry whose prose merely contains the field name does not excuse the null", () => {
            expect(
                advisoryViolations("action", null, ["transaction details were not profiled"]),
            ).toHaveLength(1);
            expect(advisoryViolations("action", null, ["no action was taken"])).toHaveLength(1);
        });

        it("a gaps entry for a sibling field with the same prefix does not excuse the null", () => {
            expect(advisoryViolations("action", null, ["action_scope: not traced"])).toHaveLength(
                1,
            );
        });

        it("a non-string gaps entry does not excuse the null", () => {
            expect(advisoryViolations("action", null, [42])).toHaveLength(1);
        });

        it("a gaps entry for another advisory field does not excuse this one", () => {
            expect(advisoryViolations("token_shape", null, ["action: not traced"])).toHaveLength(1);
        });
    });

    it(
        "degrades_silently: THE fetchers.ts:32-36 shape -- auth() called but falls back to a default " +
            "instead of rejecting, with no gaps disclosure -- fails the gate",
        () => {
            const b = baseline();
            b.sources["fixture/actions.ts"] =
                "export async function doThing() {\n" +
                "    const session = await auth();\n" +
                '    const orgId = session?.user?.org_id ?? "default-org";\n' +
                "    return orgId;\n" +
                "}\n";
            // gaps stays empty -- the degrading fallback is NOT disclosed.
            const violations = runGate(makeInputs(b));
            expect(
                violations.some(
                    (v) =>
                        v.rule === "degrades_silently" &&
                        v.id === "server_action:fixture/actions.ts#doThing",
                ),
            ).toBe(true);
        },
    );

    it("degrades_silently: the SAME degrading code IS accepted once gaps discloses it (fetchFlagPage/listBillingPlans pattern)", () => {
        const b = baseline();
        b.sources["fixture/actions.ts"] =
            "export async function doThing() {\n" +
            "    const session = await auth();\n" +
            '    const orgId = session?.user?.org_id ?? "default-org";\n' +
            "    return orgId;\n" +
            "}\n";
        b.doc.rows[1].gaps = [
            "primary_validator anchors code that calls auth() but degrades to a default instead of rejecting on no session -- NO REJECTING VALIDATOR EXISTS in this action's own chain.",
        ];
        const violations = runGate(makeInputs(b));
        expect(violations.filter((v) => v.rule === "degrades_silently")).toEqual([]);
    });

    it("degrades_silently does NOT false-positive on the checkout.ts inline-reject shape (if (!session?.access_token) return)", () => {
        const b = baseline();
        b.sources["fixture/actions.ts"] =
            "export async function doThing() {\n" +
            "    const session = await auth();\n" +
            "    if (!session?.access_token) {\n" +
            '        return { error: "Unauthorized" };\n' +
            "    }\n" +
            "    return session.access_token;\n" +
            "}\n";
        b.doc.rows[1].primary_validator = {
            description: "Inline check: if (!session?.access_token) return {error}.",
            anchor: { path: "fixture/actions.ts", line: 2, line_end: 5 },
        };
        const violations = runGate(makeInputs(b));
        expect(violations.filter((v) => v.rule === "degrades_silently")).toEqual([]);
    });

    it("degrades_silently does NOT false-positive on the feature-flags/actions.ts inline-reject shape (fetchFlagPage's own CHAOS-4728 fix: if (!session?.user?.org_id) throw)", () => {
        const b = baseline();
        b.sources["fixture/actions.ts"] =
            "export async function doThing() {\n" +
            "    const session = await auth();\n" +
            "    if (!session?.user?.org_id) {\n" +
            '        throw new Error("Unauthorized");\n' +
            "    }\n" +
            "    return session.user.org_id;\n" +
            "}\n";
        b.doc.rows[1].primary_validator = {
            description: "Inline check: if (!session?.user?.org_id) throw.",
            anchor: { path: "fixture/actions.ts", line: 2, line_end: 5 },
        };
        const violations = runGate(makeInputs(b));
        expect(violations.filter((v) => v.rule === "degrades_silently")).toEqual([]);
    });
});

describe("gate_web_auth_profiles: checkContractInputsPresent (FAIL in CI and locally; the local opt-out lists the skipped checks)", () => {
    it("nothing missing: never fatal, no message, regardless of CI", () => {
        expect(checkContractInputsPresent(true, [])).toEqual({ fatal: false, message: null });
        expect(checkContractInputsPresent(false, [])).toEqual({ fatal: false, message: null });
    });

    it("local run (inCI=false), no opt-out: a missing input is FATAL, names what is missing and the opt-out flag", () => {
        const result = checkContractInputsPresent(false, [
            "credential-classes.json (--credential-classes)",
        ]);
        expect(result.fatal).toBe(true);
        expect(result.message).toMatch(/^FAIL:/);
        expect(result.message).toContain("credential-classes.json");
        expect(result.message).toContain("--allow-missing-contract-inputs");
    });

    it("local run with the opt-out: non-fatal WARN that lists the skipped checks", () => {
        const result = checkContractInputsPresent(
            false,
            [
                "credential-classes.json (--credential-classes)",
                "endpoint-profile.schema.json (--schema)",
            ],
            true,
        );
        expect(result.fatal).toBe(false);
        expect(result.message).toMatch(/^WARN:/);
        expect(result.message).toContain("SKIPPED");
        expect(result.message).toContain("credential-classes.json");
        expect(result.message).toContain("endpoint-profile.schema.json");
        expect(result.message).toMatch(/closed-vocabulary|schema validation/);
    });

    it("CI stays fatal even with the opt-out", () => {
        const result = checkContractInputsPresent(
            true,
            ["endpoint-profile.schema.json (--schema)"],
            true,
        );
        expect(result.fatal).toBe(true);
        expect(result.message).toMatch(/^FAIL:/);
    });

    it("CI run (inCI=true): missing input is FATAL, message says FAIL and names what's missing", () => {
        const result = checkContractInputsPresent(true, [
            "credential-classes.json (--credential-classes)",
            "endpoint-profile.schema.json (--schema)",
        ]);
        expect(result.fatal).toBe(true);
        expect(result.message).toMatch(/^FAIL:/);
        expect(result.message).toContain("credential-classes.json");
        expect(result.message).toContain("endpoint-profile.schema.json");
    });
});

function envWithout(...keys: string[]): NodeJS.ProcessEnv {
    const env = { ...process.env };
    for (const k of keys) delete env[k];
    return env;
}

// CHAOS-15419: the spawned cases below run the real script, and main() discovers every route and server action
// under --root before it reads any contract input (ci/gate_web_auth_profiles.ts main()). On the whole web tree that
// discovery is most of each spawn. buildGateFixture() makes a small web root from the real repo at test time:
// - the files the symbol arrays name, at the same paths, so verify*Symbols() find every symbol;
// - the files the kept rows' anchors name (readSourceFromDisk() reads them under --root);
// - tsconfig.json (compilerOptions() reads it under --root for the @/ path alias the guard walk follows);
// - node_modules as a symlink to the real one (verifyCacheSymbols() resolves next/cache, react and next/headers
//   through it; the gate only reads);
// - the real profile document with the same top-level fields and only the rows whose source.file was copied.
// Discovery ids are relative to the process cwd (ci/discover_web_routes.ts), so a run on it has cwd = its root.
// The whole tree stays covered: "gate_web_auth_profiles: real repo state" (below) runs discovery on it in process,
// and the Quality job runs this script on it with the pinned contract inputs (bash ci/run_tests.sh auth-profiles-gate).
const GATE_PROFILE_REL = "contracts/auth/v1/endpoint-profiles.web.json";

type GateFixture = { root: string; profile: string; symbolFiles: string[]; anchorFiles: string[] };

/** The union of the `file` fields of the four symbol arrays, sorted. */
function symbolArrayFiles(): string[] {
    const files = new Set<string>();
    for (const list of [GUARD_SYMBOLS, ENTITLEMENT_SYMBOLS, CACHE_SYMBOLS, RESOLVER_SYMBOLS]) {
        for (const entry of list) if ("file" in entry) files.add(entry.file);
    }
    return [...files].sort();
}

function anchorPathOf(validator: unknown): string | null {
    if (!validator || typeof validator !== "object") return null;
    const anchor = (validator as { anchor?: unknown }).anchor;
    if (!anchor || typeof anchor !== "object") return null;
    const path = (anchor as { path?: unknown }).path;
    return typeof path === "string" ? path : null;
}

function buildGateFixture(): GateFixture {
    const root = mkdtempSync(join(tmpdir(), "gate-fixture-"));
    try {
        const symbolFiles = symbolArrayFiles();
        const doc = JSON.parse(readFileSync(resolve(WEB_ROOT, GATE_PROFILE_REL), "utf8")) as {
            rows: {
                source?: { file?: unknown };
                primary_validator?: unknown;
                reachable_validators?: unknown[];
            }[];
        };
        const rows = doc.rows.filter((row) => symbolFiles.includes(String(row.source?.file)));
        const anchorFiles = [
            ...new Set(
                rows
                    .flatMap((row) => [row.primary_validator, ...(row.reachable_validators ?? [])])
                    .map(anchorPathOf)
                    .filter((p): p is string => p !== null && !symbolFiles.includes(p)),
            ),
        ].sort();
        for (const rel of [...symbolFiles, ...anchorFiles, "tsconfig.json"]) {
            mkdirSync(dirname(join(root, rel)), { recursive: true });
            copyFileSync(resolve(WEB_ROOT, rel), join(root, rel));
        }
        symlinkSync(resolve(WEB_ROOT, "node_modules"), join(root, "node_modules"), "dir");
        const profile = join(root, GATE_PROFILE_REL);
        mkdirSync(dirname(profile), { recursive: true });
        writeFileSync(profile, JSON.stringify({ ...doc, rows }, null, 4));
        return { root, profile, symbolFiles, anchorFiles };
    } catch (error) {
        rmSync(root, { recursive: true, force: true });
        throw error;
    }
}

/** Regular files under root, relative, sorted; symlinks (node_modules) are not followed. */
function regularFilesUnder(root: string, dir = ""): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
        const rel = dir ? `${dir}/${entry.name}` : entry.name;
        if (entry.isDirectory()) out.push(...regularFilesUnder(root, rel));
        else if (entry.isFile()) out.push(rel);
    }
    return out.sort();
}

describe("gate_web_auth_profiles: the fixture web root of the spawned cases (CHAOS-15419)", () => {
    const scriptPath = resolve(WEB_ROOT, "ci/gate_web_auth_profiles.ts");
    const tsxBin = resolve(WEB_ROOT, "node_modules/.bin/tsx");
    let fixture: GateFixture;
    beforeAll(() => {
        fixture = buildGateFixture();
    });
    afterAll(() => {
        if (fixture) rmSync(fixture.root, { recursive: true, force: true });
    });

    function runOn(root: string, profile: string): ReturnType<typeof spawnSync> {
        return spawnSync(
            tsxBin,
            [scriptPath, "--root", root, "--profile", profile, "--allow-missing-contract-inputs"],
            { cwd: root, encoding: "utf8", env: envWithout("CI", "GITHUB_ACTIONS") },
        );
    }

    it("control: the fixture run discovers real surfaces and passes with 0 violations", () => {
        const result = runOn(fixture.root, fixture.profile);
        const pass = /^PASS: (\d+) routes \+ (\d+) server actions, 0 violations\.$/m.exec(
            String(result.stdout),
        );
        expect(pass, String(result.stderr)).not.toBeNull();
        expect(Number(pass?.[1]) + Number(pass?.[2])).toBeGreaterThan(0);
        expect(result.status).toBe(0);
    }, 60_000);

    it("control: a copy of the fixture without one symbol file fails naming the unverified symbol", () => {
        const copy = mkdtempSync(join(tmpdir(), "gate-fixture-copy-"));
        try {
            cpSync(fixture.root, copy, { recursive: true });
            const removed = fixture.symbolFiles[0];
            rmSync(join(copy, removed));
            const result = runOn(copy, join(copy, GATE_PROFILE_REL));
            expect(result.status).toBe(1);
            expect(result.stderr).toMatch(/\[[a-z_]+_unverified\] .*/);
            expect(result.stderr).toContain(`${removed}#`);
        } finally {
            rmSync(copy, { recursive: true, force: true });
        }
    }, 60_000);

    it("control: the fixture holds the files the symbol arrays name, the kept rows' anchors and tsconfig.json", () => {
        expect(fixture.symbolFiles).toEqual(symbolArrayFiles());
        expect(regularFilesUnder(fixture.root)).toEqual(
            [
                ...symbolArrayFiles(),
                ...fixture.anchorFiles,
                "tsconfig.json",
                GATE_PROFILE_REL,
            ].sort(),
        );
        expect(lstatSync(join(fixture.root, "node_modules")).isSymbolicLink()).toBe(true);
    });
});

describe("gate_web_auth_profiles: main() CLI, CI mode, missing contract inputs (spawns the real script)", () => {
    const scriptPath = resolve(WEB_ROOT, "ci/gate_web_auth_profiles.ts");
    const tsxBin = resolve(WEB_ROOT, "node_modules/.bin/tsx");
    // CHAOS-13439: each test spawns the real script (11.4-15.0 s alone on a host at load ~26, 3 runs).
    // Under `taskset -c 0-3 vitest --maxWorkers=32` the slowest ran 58.5 s (tier-branch-5.json of
    // fcs-12901): 58.5 s x 1.5 = 88 s, rounded to 90 s, under the 120 s cap.
    const SPAWN_CLI_TIMEOUT_MS = 90_000;
    // CHAOS-15419: each case runs on the fixture web root (buildGateFixture()); its controls are above.
    let fixture: GateFixture;
    beforeAll(() => {
        fixture = buildGateFixture();
    });
    afterAll(() => {
        if (fixture) rmSync(fixture.root, { recursive: true, force: true });
    });

    it(
        "exits 1 (not 0) under CI=true with no --credential-classes/--schema and no sibling ops checkout",
        () => {
            const env = envWithout("GITHUB_ACTIONS");
            env.CI = "true";
            const result = spawnSync(
                tsxBin,
                [scriptPath, "--root", fixture.root, "--profile", fixture.profile],
                { cwd: fixture.root, encoding: "utf8", env },
            );
            expect(result.status).toBe(1);
            expect(result.stderr).toMatch(/^FAIL:/m);
            expect(result.stderr).toContain("credential-classes.json");
            expect(result.stderr).toContain("endpoint-profile.schema.json");
        },
        SPAWN_CLI_TIMEOUT_MS,
    );

    it(
        "exits non-zero locally (CI unset) with missing inputs and no opt-out flag",
        () => {
            const env = envWithout("CI", "GITHUB_ACTIONS");
            const result = spawnSync(
                tsxBin,
                [scriptPath, "--root", fixture.root, "--profile", fixture.profile],
                { cwd: fixture.root, encoding: "utf8", env },
            );
            expect(result.status).toBe(1);
            expect(result.stderr).toMatch(/^FAIL:/m);
            expect(result.stderr).toContain("--allow-missing-contract-inputs");
        },
        SPAWN_CLI_TIMEOUT_MS,
    );

    it(
        "exits 0 locally with --allow-missing-contract-inputs and lists the skipped checks",
        () => {
            const env = envWithout("CI", "GITHUB_ACTIONS");
            const result = spawnSync(
                tsxBin,
                [
                    scriptPath,
                    "--root",
                    fixture.root,
                    "--profile",
                    fixture.profile,
                    "--allow-missing-contract-inputs",
                ],
                { cwd: fixture.root, encoding: "utf8", env },
            );
            expect(result.status).toBe(0);
            expect(result.stderr).toMatch(/^WARN:/m);
            expect(result.stderr).toContain("SKIPPED");
            expect(result.stderr).toContain("credential-classes.json");
        },
        SPAWN_CLI_TIMEOUT_MS,
    );

    it(
        "CI stays fatal even with the opt-out flag",
        () => {
            const env = envWithout("GITHUB_ACTIONS");
            env.CI = "true";
            const result = spawnSync(
                tsxBin,
                [
                    scriptPath,
                    "--root",
                    fixture.root,
                    "--profile",
                    fixture.profile,
                    "--allow-missing-contract-inputs",
                ],
                { cwd: fixture.root, encoding: "utf8", env },
            );
            expect(result.status).toBe(1);
            expect(result.stderr).toMatch(/^FAIL:/m);
        },
        SPAWN_CLI_TIMEOUT_MS,
    );
});

describe("surface_kind vocabulary is read live from the schema", () => {
    // The pin bump to ops 45b28103a added graphql_subscription to the schema's
    // surface_kind enum. This gate rejected a row using it, while the commit
    // message for that bump claimed the vocabularies were read live -- true of
    // `service`, false of `surface_kind`. The claim had been carried over from
    // the sibling acr gate, where it holds. Same design, different
    // implementation; the assertion did not transfer.
    const schemaWithSubscription = {
        $defs: {
            endpointProfile: {
                properties: {
                    surface_kind: {
                        enum: [
                            "rest",
                            "graphql_field",
                            "graphql_mutation",
                            "graphql_subscription",
                            "server_action",
                        ],
                    },
                },
            },
        },
    };

    it("accepts a surface_kind the schema allows but the fallback set does not", () => {
        const b = baseline();
        const doc = structuredClone(b.doc) as EndpointProfileDoc;
        (doc.rows[0] as Record<string, unknown>).surface_kind = "graphql_subscription";
        const violations = runGate(makeInputs(b, { doc, schemaDocument: schemaWithSubscription }));
        expect(
            violations.some(
                (v) => v.rule === "closed_vocabulary" && v.detail.includes("graphql_subscription"),
            ),
        ).toBe(false);
    });

    it("still rejects a surface_kind the schema does not allow", () => {
        // The vocabulary must stay CLOSED -- reading it live must not mean
        // accepting anything.
        const b = baseline();
        const doc = structuredClone(b.doc) as EndpointProfileDoc;
        (doc.rows[0] as Record<string, unknown>).surface_kind = "not_a_real_surface_kind";
        const violations = runGate(makeInputs(b, { doc, schemaDocument: schemaWithSubscription }));
        expect(
            violations.some(
                (v) =>
                    v.rule === "closed_vocabulary" && v.detail.includes("not_a_real_surface_kind"),
            ),
        ).toBe(true);
    });
});

describe("tests.yml: an inventory-only change must still run the gate", () => {
    // THE CLASS, not the instance. The gate is correct when the quality job
    // runs; the defect was that a PR touching ONLY the inventory did not run
    // it. `changes.code` had no contracts pattern, so code=false skipped
    // quality and the aggregate job succeeded having checked nothing -- the
    // one file most likely to be edited alone being the edit that skips its
    // own check.
    //
    // Asserted against the workflow text rather than mocked, and paired with a
    // negative control below, because an assertion that cannot fail is the
    // thing this whole PR exists to catch.
    function codeFilterPatterns(workflow: string): string[] {
        const lines = workflow.split("\n");
        const start = lines.findIndex((l) => /^\s+code:\s*$/.test(l));
        if (start === -1) return [];
        const out: string[] = [];
        for (const line of lines.slice(start + 1)) {
            const m = /^\s+- '(.+)'\s*$/.exec(line);
            if (m) {
                out.push(m[1]);
                continue;
            }
            if (/^\s+#/.test(line) || line.trim() === "") continue;
            break;
        }
        return out;
    }

    const workflowText = readFileSync(resolve(WEB_ROOT, ".github/workflows/tests.yml"), "utf8");

    it("the code filter covers the endpoint-profile inventory", () => {
        const patterns = codeFilterPatterns(workflowText);
        expect(patterns.length).toBeGreaterThan(0);
        const covers = patterns.some((p) => p === "contracts/**" || p.startsWith("contracts/auth"));
        expect(covers).toBe(true);
    });

    it("negative control: the same assertion fails when the contracts pattern is removed", () => {
        const mutated = workflowText
            .split("\n")
            .filter((l) => !/^\s+- 'contracts\/\*\*'\s*$/.test(l))
            .join("\n");
        const patterns = codeFilterPatterns(mutated);
        expect(patterns.length).toBeGreaterThan(0);
        const covers = patterns.some((p) => p === "contracts/**" || p.startsWith("contracts/auth"));
        expect(covers).toBe(false);
    });
});

describe("discover_web_routes: legal export forms and route locations", () => {
    // Each of these was EXECUTED against the gate before the fix and returned a
    // clean PASS with a real surface invisible to it. They are ordinary
    // TypeScript and ordinary Next.js layout, not exotic constructions.

    function scratchTree(): string {
        const dir = mkdtempSync(join(tmpdir(), "web-discovery-"));
        mkdirSync(join(dir, "src/app/api/hidden"), { recursive: true });
        mkdirSync(join(dir, "src/app/(group)/deep/nested"), { recursive: true });
        mkdirSync(join(dir, "src/app/actions"), { recursive: true });
        writeFileSync(
            join(dir, "src/app/api/hidden/route.ts"),
            'const handler = async () => new Response("secret");\nexport { handler as POST };\n',
        );
        writeFileSync(
            join(dir, "src/app/(group)/deep/nested/route.ts"),
            "export async function GET() { return new Response('ok'); }\n",
        );
        writeFileSync(
            join(dir, "src/app/actions/probe.ts"),
            '/* licence header */\n"use server";\nexport async function hiddenAction() { return 1; }\n',
        );
        return dir;
    }

    it("finds a handler exported as `export { handler as POST }`", () => {
        const dir = scratchTree();
        try {
            const routes = discoverRoutes(dir);
            expect(routes.some((r) => r.method === "POST" && r.route === "/api/hidden")).toBe(true);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("finds route handlers outside src/app/api and strips route groups from the path", () => {
        // The live gap this closed: two authenticated admin route handlers and
        // /health sat outside src/app/api and were absent from the inventory,
        // which nonetheless claimed to enumerate every route.
        const dir = scratchTree();
        try {
            const routes = discoverRoutes(dir);
            expect(routes.some((r) => r.route === "/deep/nested")).toBe(true);
            expect(routes.some((r) => r.route.includes("(group)"))).toBe(false);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('recognises a "use server" module preceded by a block comment', () => {
        const dir = scratchTree();
        try {
            const { actions } = discoverServerActionFiles(dir);
            expect(actions.map((a) => a.exportName)).toContain("hiddenAction");
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("discover_web_routes: every exported action on a line is discovered", () => {
    it("finds BOTH actions when two are written on one line", () => {
        // CHAOS-3273 merge-gate, EXECUTED against the real tree: discovery
        // used one .exec() per line, so the second export was invisible. With
        // the first profiled and the second not, the gate reported
        //   PASS: 18 routes + 151 server actions, 0 violations.
        // while an entirely unprofiled Server Action sat in the source.
        // Guardrail G-1 defeated by a semicolon. The sibling acr gate had the
        // identical defect in Go.
        const dir = mkdtempSync(join(tmpdir(), "web-sameline-"));
        const actionsDir = join(dir, "src/app/(app)/probe");
        mkdirSync(actionsDir, { recursive: true });
        writeFileSync(
            join(actionsDir, "actions.ts"),
            '"use server";\n' +
                "export async function alphaProbe() { return 1; } export async function betaProbe() { return 2; }\n",
        );
        const cwd = process.cwd();
        try {
            process.chdir(dir);
            const { actions } = discoverServerActionFiles(dir);
            const names = actions.map((a) => a.exportName).sort();
            expect(names).toEqual(["alphaProbe", "betaProbe"]);
        } finally {
            process.chdir(cwd);
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("CHAOS-4792: AST discovery recognises the legal forms the text matcher missed", () => {
    function tree(files: Record<string, string>): string {
        const dir = mkdtempSync(join(tmpdir(), "web-ast-"));
        for (const [rel, text] of Object.entries(files)) {
            const full = join(dir, rel);
            mkdirSync(join(full, ".."), { recursive: true });
            writeFileSync(full, text);
        }
        return dir;
    }
    function routesOf(files: Record<string, string>) {
        const dir = tree(files);
        try {
            return discoverRoutes(dir).map((r) => `${r.method} ${r.route}`);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }
    function actionsOf(files: Record<string, string>) {
        const dir = tree(files);
        try {
            return discoverServerActionFiles(dir).actions.map((a) => a.id.replace(/^.*#/, ""));
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }

    it("class 1: route.js and actions.js are scanned (.js/.jsx/.mjs)", () => {
        expect(
            routesOf({ "src/app/api/a/route.js": "export async function GET() { return null }\n" }),
        ).toEqual(["GET /api/a"]);
        expect(
            routesOf({ "src/app/api/b/route.jsx": "export const POST = async () => null;\n" }),
        ).toEqual(["POST /api/b"]);
        expect(
            actionsOf({
                "src/app/actions.js": '"use server";\nexport async function jsAction() {}\n',
            }),
        ).toEqual(["jsAction"]);
    });

    it("class 2: `export const GET = async () => ...` is a handler (also non-async const, aliases, re-exports)", () => {
        expect(
            routesOf({
                "src/app/api/c/route.ts": "export const GET = async () => new Response('x');\n",
            }),
        ).toEqual(["GET /api/c"]);
        expect(
            routesOf({
                "src/app/api/d/route.ts":
                    "const h = () => new Response('x');\nexport { h as DELETE, h as PUT };\n",
            }).sort(),
        ).toEqual(["DELETE /api/d", "PUT /api/d"]);
        expect(routesOf({ "src/app/api/e/route.ts": "export { PATCH } from './impl';\n" })).toEqual(
            ["PATCH /api/e"],
        );
        expect(
            routesOf({
                "src/app/api/f/route.ts": "export {\n  h as\n  HEAD,\n};\nconst h = () => null;\n",
            }),
        ).toEqual(["HEAD /api/f"]);
    });

    it("`export * from` follows a relative module: each served method is its own record", () => {
        expect(
            routesOf({
                "src/app/api/g/route.ts": "export * from './impl';\n",
                "src/app/api/g/impl.ts":
                    "export const GET = async () => null;\nexport async function POST() {}\nexport const helper = 1;\n",
            }).sort(),
        ).toEqual(["GET /api/g", "POST /api/g"]);
    });

    it("`export *` follows a chain of any depth", () => {
        const files: Record<string, string> = {
            "src/app/api/deep/route.ts": "export * from './m1';\n",
        };
        for (let i = 1; i < 12; i++)
            files[`src/app/api/deep/m${i}.ts`] = `export * from './m${i + 1}';\n`;
        files["src/app/api/deep/m12.ts"] = "export const GET = async () => null;\n";
        expect(routesOf(files)).toEqual(["GET /api/deep"]);
    });

    it("`export *` follows a tsconfig path alias to the real handlers", () => {
        expect(
            routesOf({
                "tsconfig.json": JSON.stringify({
                    compilerOptions: { baseUrl: ".", paths: { "@/*": ["./src/*"] } },
                }),
                "src/app/api/alias/route.ts": "export * from '@/handlers';\n",
                "src/handlers.ts": "export const GET = async () => null;\n",
            }),
        ).toEqual(["GET /api/alias"]);
    });

    it("`export *` from a cycle terminates", () => {
        expect(
            routesOf({
                "src/app/api/cyc/route.ts": "export * from './a';\nexport const PUT = 1;\n",
                "src/app/api/cyc/a.ts": "export * from './b';\n",
                "src/app/api/cyc/b.ts": "export * from './a';\nexport const GET = 1;\n",
            }).sort(),
        ).toEqual(["GET /api/cyc", "PUT /api/cyc"]);
    });

    it("`export *` from an unresolvable module demands a row per method, never one row", () => {
        expect(
            routesOf({ "src/app/api/g2/route.ts": "export * from 'some-package';\n" }).sort(),
        ).toEqual(
            ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"].map((m) => `${m} /api/g2`),
        );
    });

    it("route files with a dotted pageExtension prefix are routes (route.page.ts, route.demo.tsx)", () => {
        expect(
            routesOf({
                "src/app/api/p/route.page.ts": "export async function GET() {}\n",
                "src/app/api/q/route.demo.tsx": "export const POST = async () => null;\n",
                "src/app/api/r/route.test.ts": "export async function GET() {}\n",
            }).sort(),
        ).toEqual(["GET /api/p", "POST /api/q"]);
    });

    it("route.mjs / route.cjs are not Next routes (pageExtensions: tsx ts jsx js)", () => {
        expect(
            routesOf({
                "src/app/api/m/route.mjs": "export async function GET() {}\n",
                "src/app/api/n/route.cjs": "exports.GET = () => null;\n",
            }),
        ).toEqual([]);
    });

    it('an escaped directive string ("use\\x20server") is the directive', () => {
        expect(
            actionsOf({
                "src/esc.ts": '"use\\x20server";\nexport async function escapedAction() {}\n',
            }),
        ).toEqual(["escapedAction"]);
    });

    it("export default is not an HTTP method handler", () => {
        expect(
            routesOf({ "src/app/api/h/route.ts": "export default function GET() {}\n" }),
        ).toEqual([]);
    });

    it("class 3: the directive is recognised without a semicolon, in either quote style", () => {
        expect(
            actionsOf({ "src/a.ts": "'use server'\nexport async function noSemi() {}\n" }),
        ).toEqual(["noSemi"]);
        expect(actionsOf({ "src/b.ts": '"use server"\nexport async function dq() {}\n' })).toEqual([
            "dq",
        ]);
        expect(
            actionsOf({
                "src/c.ts":
                    "'use client-not-this';\n'use server';\nexport async function afterOther() {}\n",
            }),
        ).toEqual(["afterOther"]);
    });

    it("a directive split across lines or after code is judged by the AST, not by line shape", () => {
        expect(
            actionsOf({
                "src/d.ts": "\n\n  'use server'\n\n;export async function spaced() {}\n",
            }),
        ).toEqual(["spaced"]);
        // not a directive: it follows a statement
        expect(
            actionsOf({
                "src/e.ts": "const x = 1;\n'use server';\nexport async function notAction() {}\n",
            }),
        ).toEqual([]);
        // a string that merely contains the words is not a directive
        expect(
            actionsOf({ "src/f.ts": "'not use server';\nexport async function nope() {}\n" }),
        ).toEqual([]);
    });

    it("file-level: every exported value is an action (const arrow, alias, re-export, default); types are not", () => {
        expect(
            actionsOf({
                "src/g.ts":
                    "'use server'\n" +
                    "export const arrow = async () => 1;\n" +
                    "async function inner() {}\n" +
                    "export { inner as aliased };\n" +
                    "export { remote } from './other';\n" +
                    "export default async function () {}\n" +
                    "export type T = string;\nexport interface I {}\n",
            }).sort(),
        ).toEqual(["aliased", "arrow", "default", "remote"]);
    });

    it("function-level: an inline `use server` function is an action, in a file with no file-level directive", () => {
        const names = actionsOf({
            "src/app/page.tsx":
                "export default function Page() {\n" +
                "  async function save() {\n    'use server'\n    return 1;\n  }\n" +
                '  const other = async () => {\n    "use server";\n  };\n' +
                "  async function notAnAction() { return 2; }\n" +
                "  return null;\n}\n",
        });
        expect(names.sort()).toEqual(["other", "save"]);
    });
});

describe("CHAOS-4792 class 4: a row cannot choose which checks apply to it", () => {
    it("a server_action id relabelled `rest` fails and cannot suppress the action checks", () => {
        const b = baseline();
        const row = b.doc.rows.find((r) => r.id.startsWith("server_action:"))!;
        row.surface_kind = "rest";
        row.method = null;
        row.route = null;
        row.primary_validator = null;
        row.gaps = [];
        const violations = runGate(makeInputs(b));
        expect(violations.map((v) => v.rule)).toContain("surface_kind_mismatch");
        // discovery-keyed check still fires: protected action with null validator and no gap
        expect(violations.map((v) => v.rule)).toContain("unstated_null");
    });

    it("a rest id relabelled server_action fails", () => {
        const b = baseline();
        b.doc.rows[0].surface_kind = "server_action";
        const violations = runGate(makeInputs(b));
        expect(violations.map((v) => v.rule)).toContain("surface_kind_mismatch");
    });

    it("a graphql_* label on a discovered id also fails (no exemption by label)", () => {
        const b = baseline();
        b.doc.rows[1].surface_kind = "graphql_field";
        const violations = runGate(makeInputs(b));
        expect(violations.map((v) => v.rule)).toContain("surface_kind_mismatch");
    });
});

describe("CHAOS-4780: discovery reports whether a handler is guarded", () => {
    // The guard functions are identified by SYMBOL (declaring file + name), so
    // every tree below carries the real declarations at their real paths.
    const REAL_GUARD_FILE =
        "export async function getSessionContext() {\n" +
        "  const session = await auth();\n" +
        "  if (!session?.access_token) { throw new Error('Unauthorized'); }\n" +
        "  return { token: session.access_token };\n}\n" +
        "export async function getToken() { const c = await getSessionContext(); return c.token; }\n" +
        "export async function requireSuperuserToken() {\n" +
        "  const session = await auth();\n" +
        "  if (!session?.access_token) { throw new Error('Unauthorized'); }\n" +
        "  return session.access_token;\n}\n" +
        "declare function auth(): Promise<{ access_token?: string } | null>;\n";
    const SHARED = {
        "src/lib/admin/server/_shared.ts": REAL_GUARD_FILE,
        "tsconfig.json": JSON.stringify({
            compilerOptions: { baseUrl: ".", paths: { "@/*": ["./src/*"] } },
        }),
    };
    function tree(files: Record<string, string>): string {
        const dir = mkdtempSync(join(tmpdir(), "web-guard-"));
        for (const [rel, text] of Object.entries({ ...SHARED, ...files })) {
            const full = join(dir, rel);
            mkdirSync(join(full, ".."), { recursive: true });
            writeFileSync(full, text);
        }
        return dir;
    }
    function routeFields(files: Record<string, string>) {
        const dir = tree(files);
        try {
            const r = discoverRoutes(dir)[0];
            return { guarded: r.guarded, guardUnresolved: r.guardUnresolved };
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }
    function guardOfRoute(files: Record<string, string>): boolean | undefined {
        return routeFields(files).guarded;
    }
    function guardsOfActions(files: Record<string, string>): Record<string, boolean | undefined> {
        const dir = tree(files);
        try {
            const { actions } = discoverServerActionFiles(dir);
            return Object.fromEntries(
                actions
                    .filter((a) => !a.file.includes("_shared"))
                    .map((a) => [a.exportName, a.guarded]),
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }

    it("a route calling a guard function is guarded; one without is not", () => {
        expect(
            guardOfRoute({
                "src/app/api/a/route.ts":
                    "import { getSessionContext } from '@/lib/admin/server/_shared';\n" +
                    "export async function GET() { await getSessionContext(); return null; }\n",
            }),
        ).toBe(true);
        expect(
            guardOfRoute({
                "src/app/api/b/route.ts": "export async function GET() { return null; }\n",
            }),
        ).toBe(false);
    });

    it("a local helper that shares a guard's name is NOT a guard", () => {
        expect(
            guardOfRoute({
                "src/app/api/n/route.ts":
                    "async function getSessionContext() { return null; }\n" +
                    "export async function GET() { await getSessionContext(); return null; }\n",
            }),
        ).toBe(false);
        expect(
            guardOfRoute({
                "src/app/api/n2/route.ts":
                    "import { getToken } from './other';\n" +
                    "export async function GET() { await getToken(); return null; }\n",
                "src/app/api/n2/other.ts": "export async function getToken() { return null; }\n",
            }),
        ).toBe(false);
    });

    it("an aliased import of a real guard IS a guard", () => {
        expect(
            guardOfRoute({
                "src/app/api/al/route.ts":
                    "import { getToken as fetchTheToken } from '@/lib/admin/server/_shared';\n" +
                    "export async function GET() { await fetchTheToken(); return null; }\n",
            }),
        ).toBe(true);
    });

    it("a guard reached through a wrapper the handler is passed to counts", () => {
        expect(
            guardOfRoute({
                "src/app/api/w/route.ts":
                    "import { withAuth } from './withAuth';\n" +
                    "export const GET = withAuth(async () => new Response('x'));\n",
                "src/app/api/w/withAuth.ts":
                    "import { getSessionContext } from '@/lib/admin/server/_shared';\n" +
                    "export function withAuth(h: () => Promise<Response>) { return async () => { await getSessionContext(); return h(); }; }\n",
            }),
        ).toBe(true);
    });

    it("the guard may sit in a function the handler calls, in another file, through a path alias", () => {
        expect(
            guardOfRoute({
                "src/app/api/c/route.ts":
                    "import { load } from '@/lib/load';\nexport const GET = async () => load();\n",
                "src/lib/load.ts":
                    "import { inner } from './inner';\nexport async function load() { return inner(); }\n",
                "src/lib/inner.ts":
                    "import { getToken } from '@/lib/admin/server/_shared';\nexport async function inner() { await getToken(); }\n",
            }),
        ).toBe(true);
    });

    it("a call cycle with no guard terminates and reports unguarded", () => {
        expect(
            guardOfRoute({
                "src/app/api/d/route.ts":
                    "import { a } from './a';\nexport async function GET() { return a(); }\n",
                "src/app/api/d/a.ts":
                    "import { b } from './b';\nexport function a() { return b(); }\n",
                "src/app/api/d/b.ts":
                    "import { a } from './a';\nexport function b() { return a(); }\n",
            }),
        ).toBe(false);
    });

    it("a call chain longer than the depth bound is unresolved, never guarded", () => {
        const files: Record<string, string> = {
            "src/app/api/deep/route.ts":
                "import { f0 } from './f0';\nexport async function GET() { return f0(); }\n",
        };
        for (let i = 0; i < 14; i++)
            files[`src/app/api/deep/f${i}.ts`] =
                `import { f${i + 1} } from './f${i + 1}';\nexport function f${i}() { return f${i + 1}(); }\n`;
        files["src/app/api/deep/f14.ts"] =
            "import { getToken } from '@/lib/admin/server/_shared';\nexport async function f14() { await getToken(); }\n";
        expect(routeFields(files)).toEqual({ guarded: undefined, guardUnresolved: true });
    });

    it("the closed inline reject shapes count; a header-only use of the session does not", () => {
        expect(
            guardOfRoute({
                "src/app/api/e/route.ts":
                    "export async function GET() { if (!session?.access_token) { return null; } return 1; }\n",
            }),
        ).toBe(true);
        expect(
            guardOfRoute({
                "src/app/api/f/route.ts":
                    "export async function GET() { const h = {}; if (session?.access_token) { h.a = 1; } return h; }\n",
            }),
        ).toBe(false);
        // the rejecting branch only logs; the `return` after it is not part of the branch
        expect(
            guardOfRoute({
                "src/app/api/f2/route.ts":
                    "export async function GET() { if (!session?.access_token) { console.log('no session'); } return new Response('secret'); }\n",
            }),
        ).toBe(false);
    });

    it("a function defined in the handler but never called or passed is not executed", () => {
        expect(
            guardOfRoute({
                "src/app/api/u/route.ts":
                    "import { getSessionContext } from '@/lib/admin/server/_shared';\n" +
                    "export async function GET() { async function neverCalled() { await getSessionContext(); } return new Response('x'); }\n",
            }),
        ).toBe(false);
        expect(
            guardOfRoute({
                "src/app/api/u2/route.ts":
                    "import { getSessionContext } from '@/lib/admin/server/_shared';\n" +
                    "export async function GET() { async function run() { await getSessionContext(); } await run(); return new Response('x'); }\n",
            }),
        ).toBe(true);
    });

    it("a handler passed by reference to a wrapper, and a value alias of a guard, count", () => {
        expect(
            guardOfRoute({
                "src/app/api/r/route.ts":
                    "import { getToken } from '@/lib/admin/server/_shared';\n" +
                    "import { withAuth } from './withAuth';\n" +
                    "async function handler() { await getToken(); return new Response('x'); }\n" +
                    "export const GET = withAuth(handler);\n",
                "src/app/api/r/withAuth.ts":
                    "export function withAuth(h: () => Promise<Response>) { return h; }\n",
            }),
        ).toBe(true);
        expect(
            guardOfRoute({
                "src/app/api/v/route.ts":
                    "import { getToken } from '@/lib/admin/server/_shared';\n" +
                    "const check = getToken;\n" +
                    "export async function GET() { await check(); return new Response('x'); }\n",
            }),
        ).toBe(true);
    });

    it("verifyGuardSymbols passes for real guards and fails for a hollowed-out one", () => {
        const dir = tree({});
        try {
            // fixture declares only three of the symbols; the rest are reported missing
            const missing = verifyGuardSymbols(dir);
            expect(missing.some((m) => m.endsWith("#getSessionContext"))).toBe(false);
            expect(missing.some((m) => m.endsWith("#getToken"))).toBe(false);
            expect(missing.some((m) => m.endsWith("#getAuthHeaders"))).toBe(true);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
        const hollow = tree({
            "src/lib/admin/server/_shared.ts":
                "export async function getSessionContext() { return { token: 'dummy' }; }\n" +
                "export async function getToken() { return 'dummy'; }\n" +
                "export async function requireSuperuserToken() { return 'dummy'; }\n",
        });
        try {
            const bad = verifyGuardSymbols(hollow);
            expect(bad.some((m) => m.endsWith("#getSessionContext"))).toBe(true);
            expect(bad.some((m) => m.endsWith("#getToken"))).toBe(true);
        } finally {
            rmSync(hollow, { recursive: true, force: true });
        }
    });

    it("a guard call whose promise is neither awaited nor returned protects nothing", () => {
        const head = "import { getSessionContext } from '@/lib/admin/server/_shared';\n";
        expect(
            guardOfRoute({
                "src/app/api/ig1/route.ts":
                    head +
                    "export async function GET() { getSessionContext(); return new Response('secret'); }\n",
            }),
        ).toBe(false);
        expect(
            guardOfRoute({
                "src/app/api/ig2/route.ts":
                    head +
                    "export async function GET() { void getSessionContext(); return new Response('secret'); }\n",
            }),
        ).toBe(false);
        expect(
            guardOfRoute({
                "src/app/api/ig3/route.ts":
                    head +
                    "export async function GET() { await getSessionContext(); return new Response('x'); }\n",
            }),
        ).toBe(true);
    });

    it("code that can never run does not count: after a return, or in an if (false) arm", () => {
        const head = "import { getSessionContext } from '@/lib/admin/server/_shared';\n";
        expect(
            guardOfRoute({
                "src/app/api/dc1/route.ts":
                    head +
                    "export async function GET() { return new Response('secret'); await getSessionContext(); }\n",
            }),
        ).toBe(false);
        expect(
            guardOfRoute({
                "src/app/api/dc2/route.ts":
                    head +
                    "export async function GET() { if (false) { await getSessionContext(); } return new Response('secret'); }\n",
            }),
        ).toBe(false);
    });

    it("`export const GET = handler` resolves the identifier to the handler's body", () => {
        expect(
            guardOfRoute({
                "src/app/api/id/route.ts":
                    "import { getToken } from '@/lib/admin/server/_shared';\n" +
                    "async function handler() { await getToken(); return new Response('x'); }\n" +
                    "export const GET = handler;\n",
            }),
        ).toBe(true);
    });

    it("two inline actions on one line each get their own guard state", () => {
        expect(
            guardsOfActions({
                "src/app/page.tsx":
                    "import { getSessionContext } from '@/lib/admin/server/_shared';\n" +
                    "export default function P() { async function guardedAction() { 'use server'; await getSessionContext(); } async function openAction() { 'use server'; return 1; } return null; }\n",
            }),
        ).toEqual({ guardedAction: true, openAction: false });
    });

    it("a relative root gives the same guard verdicts as an absolute one", () => {
        const dir = tree({
            "src/app/api/rel/route.ts":
                "import { getToken } from '@/lib/admin/server/_shared';\n" +
                "export async function GET() { await getToken(); return new Response('x'); }\n",
        });
        const cwd = process.cwd();
        try {
            process.chdir(dir);
            expect(verifyGuardSymbols(".").filter((m) => m.endsWith("#getToken"))).toEqual([]);
            expect(discoverRoutes(".")[0].guarded).toBe(true);
            expect(discoverServerActionFiles(".").actions).toEqual([]);
        } finally {
            process.chdir(cwd);
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("verifyGuardSymbols rejects hollow guards whose reject is dead, nested or conditional", () => {
        const hollow = tree({
            "src/lib/admin/server/_shared.ts":
                // reject only in an uncalled nested function
                "export async function getSessionContext() { async function never() { const s = await auth(); if (!s?.access_token) { throw new Error('x'); } } return { token: 'dummy' }; }\n" +
                // guard call after an unconditional return
                "export async function getToken() { return 'dummy'; await getSessionContext(); }\n" +
                // guard call in an if (false) arm
                "export async function requireSuperuserToken() { if (false) { await getToken(); } return 'dummy'; }\n" +
                "declare function auth(): Promise<{ access_token?: string } | null>;\n",
        });
        try {
            const bad = verifyGuardSymbols(hollow);
            for (const name of ["getSessionContext", "getToken", "requireSuperuserToken"])
                expect(bad.some((m) => m.endsWith("#" + name))).toBe(true);
        } finally {
            rmSync(hollow, { recursive: true, force: true });
        }
    });

    it("server actions: file-level and inline actions report their own guard state", () => {
        expect(
            guardsOfActions({
                "src/actions.ts":
                    "'use server'\nimport { getToken } from '@/lib/admin/server/_shared';\n" +
                    "export async function guardedAction() { await getToken(); }\nexport async function openAction() { return 1; }\n",
                "src/app/page.tsx":
                    "import { getSessionContext } from '@/lib/admin/server/_shared';\n" +
                    "export default function P() {\n  async function inlineOpen() {\n    'use server'\n    return 1;\n  }\n  async function inlineGuarded() {\n    'use server'\n    await getSessionContext();\n  }\n  return null;\n}\n",
            }),
        ).toEqual({
            guardedAction: true,
            openAction: false,
            inlineOpen: false,
            inlineGuarded: true,
        });
    });

    it("a handler that cannot be resolved to a function makes no claim", () => {
        expect(
            guardOfRoute({
                "src/app/api/g/route.ts": "export const { GET } = handlers;\n",
            }),
        ).toBeUndefined();
    });
});

describe("CHAOS-4780: a row's protection claim must match what discovery found", () => {
    function guardedBaseline(guarded: boolean) {
        const b = baseline();
        b.routes[0].guarded = guarded;
        b.actions[0].guarded = guarded;
        return b;
    }

    it("accepts rows that agree with discovery", () => {
        expect(runGate(makeInputs(guardedBaseline(true)))).toEqual([]);
    });

    it("direction 1: a guarded surface relabelled public fails", () => {
        const b = guardedBaseline(true);
        b.doc.rows[0].classification = "public";
        b.doc.rows[0].public_rationale = "health-style endpoint";
        const violations = runGate(makeInputs(b));
        expect(violations.map((v) => v.rule)).toContain("claim_contradicts_source");
    });

    it("a guarded surface with primary_validator: null and no gaps fails", () => {
        const b = guardedBaseline(true);
        b.doc.rows[0].primary_validator = null;
        b.doc.rows[0].gaps = [];
        const violations = runGate(makeInputs(b));
        expect(
            violations.filter((v) => v.rule === "claim_contradicts_source").map((v) => v.id),
        ).toEqual([b.doc.rows[0].id]);
    });

    it("direction 2: a protected row on a surface with no guard found fails unless gaps discloses it", () => {
        const b = guardedBaseline(false);
        expect(runGate(makeInputs(b)).map((v) => v.rule)).toContain("claim_contradicts_source");
        const disclosed = guardedBaseline(false);
        disclosed.doc.rows[0].gaps = [
            "primary_validator: no rejecting guard in the handler; proxy.ts gates this path.",
        ];
        disclosed.doc.rows[1].gaps = ["No rejecting guard: primary_validator does not reject."];
        expect(
            runGate(makeInputs(disclosed)).filter((v) => v.rule === "claim_contradicts_source"),
        ).toEqual([]);
    });

    it("a gaps entry that merely contains the word guard does not disclose a missing guard", () => {
        const b = guardedBaseline(false);
        b.doc.rows[0].gaps = ["Guard uses the normal request timeout."];
        expect(
            runGate(makeInputs(b)).filter(
                (v) => v.rule === "claim_contradicts_source" && v.id === b.doc.rows[0].id,
            ),
        ).toHaveLength(1);
    });

    it("an unverified guard symbol fails the gate", () => {
        const b = guardedBaseline(true);
        const v = runGate(makeInputs(b, { unverifiedGuardSymbols: ["src/x.ts#getToken"] }));
        expect(v.map((x) => x.rule)).toContain("guard_symbol_unverified");
    });

    it("a surface whose guard walk hit its bound fails closed", () => {
        const b = baseline();
        b.routes[0].guardUnresolved = true;
        expect(runGate(makeInputs(b)).map((v) => v.rule)).toContain("guard_unresolved");
    });

    it("a surface whose guard state is unknown is not reconciled", () => {
        const b = baseline();
        b.doc.rows[0].classification = "public";
        b.doc.rows[0].public_rationale = "x";
        expect(runGate(makeInputs(b)).filter((v) => v.rule === "claim_contradicts_source")).toEqual(
            [],
        );
    });
});

describe("gate_web_auth_profiles: a row that accepts two credential classes must name a selector (CHAOS-10199)", () => {
    // Mirrors the ops rule in endpoint-profile.schema.json ($defs.endpointProfile.allOf):
    // 2+ accepted classes requires class_disambiguator. The pinned ops schema
    // carries it only after the next pin bump, so the gate mechanism is
    // proven here on a fixture schema and the committed rows are checked directly.
    const TWO_CLASS_RULE_SCHEMA = {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        type: "object",
        properties: {
            rows: {
                type: "array",
                items: {
                    type: "object",
                    properties: {
                        accepted_credential_classes: { type: "array" },
                        class_disambiguator: { type: "object" },
                    },
                    allOf: [
                        {
                            if: {
                                properties: {
                                    accepted_credential_classes: { type: "array", minItems: 2 },
                                },
                                required: ["accepted_credential_classes"],
                            },
                            then: { required: ["class_disambiguator"] },
                        },
                    ],
                },
            },
        },
    } as const;

    it("a two-class row without a selector fails full schema validation", () => {
        const b = baseline();
        const doc = structuredClone(b.doc) as EndpointProfileDoc;
        (doc.rows[0] as Record<string, unknown>).accepted_credential_classes = [
            "auth_js_browser_session",
            "acr_device_flow_code",
        ];
        const violations = runGate(makeInputs(b, { doc, schemaDocument: TWO_CLASS_RULE_SCHEMA }));
        expect(
            violations.some(
                (v) => v.rule === "schema_violation" && v.detail.includes("class_disambiguator"),
            ),
        ).toBe(true);
    });

    it("every committed web row accepts at most one credential class (web carries no selector or marker)", () => {
        const doc = JSON.parse(
            readFileSync(resolve(WEB_ROOT, "contracts/auth/v1/endpoint-profiles.web.json"), "utf8"),
        ) as EndpointProfileDoc;
        const offenders = doc.rows
            .filter((row) => row.accepted_credential_classes.length >= 2)
            .map((row) => row.id);
        expect(offenders).toEqual([]);
    });
});

describe("gate_web_auth_profiles: real repo state", () => {
    it("the committed endpoint-profiles.web.json currently has zero violations against live discovery", () => {
        const doc = JSON.parse(
            readFileSync(resolve(WEB_ROOT, "contracts/auth/v1/endpoint-profiles.web.json"), "utf8"),
        );
        const routes = discoverRoutes(WEB_ROOT);
        const { actions } = discoverServerActionFiles(WEB_ROOT);
        const violations = runGate({
            unverifiedGuardSymbols: verifyGuardSymbols(WEB_ROOT),
            discoveredRoutes: routes,
            discoveredActions: actions,
            doc,
            // credential-classes.json/endpoint-profile.schema.json live in the
            // sibling ops lane worktree in THIS dev environment, not in a
            // location this test can rely on in every CI runner --
            // closed_vocabulary for accepted_credential_classes/service is
            // intentionally not exercised here (each has its own
            // seeded-fixture test above); every OTHER rule still runs against
            // the real rows.
            credentialClasses: null,
            serviceVocabulary: null,
            schemaDocument: null,
            credentialClassesDocument: null,
            credentialClassesSchemaDocument: null,
            readSource: (path, line, lineEnd) => {
                try {
                    const lines = readFileSync(resolve(WEB_ROOT, path), "utf8").split("\n");
                    return lines.slice(Math.max(0, line - 1), lineEnd).join("\n");
                } catch {
                    return null;
                }
            },
        });
        expect(violations).toEqual([]);
    }, 90_000);
});

describe("gate_web_auth_profiles: proof binding (polarity, callee binding, casts, scalar types)", () => {
    const PAGER_FILE = "src/lib/admin/server/canonicalIncidentIngestion.ts";
    const PAGER_ID = `${PAGER_FILE}#requirePagerDutyCreationEntitlement`;
    const STUB =
        "async function getCanonicalIncidentIngestionEntitlement() { return { data: { enabled: false } }; }\n";
    const ACR = [
        'import { fetchBoundedJson } from "./http";',
        "const schema = { safeParse: (_v: unknown) => ({ success: false, data: { is_valid: false } }) };",
        "export async function requireAcrEntitlement(): Promise<void> {",
        "    const entitlement = await fetchBoundedJson({});",
        "    if (entitlement.status !== 200) { throw new Error('down'); }",
        "    const parsed = schema.safeParse(entitlement.value);",
        "    if (!parsed.success || !parsed.data.is_valid) { throw new Error('no'); }",
        "}",
        "export async function resolveOpsCredentialIssuanceAuthorization() { await requireAcrEntitlement(); return 1; }",
        "",
    ].join("\n");

    function scratch(files: Record<string, string>): string {
        const dir = mkdtempSync(join(tmpdir(), "web-bind-"));
        for (const [name, text] of Object.entries(files)) {
            mkdirSync(join(dir, name, ".."), { recursive: true });
            writeFileSync(join(dir, name), text);
        }
        return dir;
    }
    function badGates(pagerSource: string): string[] {
        const dir = scratch({ [PAGER_FILE]: pagerSource, "src/lib/acr/ops.ts": ACR });
        try {
            return verifyEntitlementSymbols(dir);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }
    const gate = (cond: string, helper = STUB) =>
        helper +
        [
            "export async function requirePagerDutyCreationEntitlement(): Promise<void> {",
            "    const entitlement = await getCanonicalIncidentIngestionEntitlement();",
            `    if (${cond}) { throw new Error('no'); }`,
            "}",
            "",
        ].join("\n");

    it("control: the faithful gate and the real gates are live", () => {
        expect(badGates(gate("entitlement.data?.enabled !== true"))).toEqual([]);
        expect(verifyEntitlementSymbols(WEB_ROOT)).toEqual([]);
    });

    it("RED 1: a throw on the ENABLED value is not live (polarity is bound to the refusal)", () => {
        for (const cond of [
            "entitlement.data?.enabled === true",
            "entitlement.data?.enabled !== false",
            "entitlement.data?.enabled !== null",
            "entitlement.status === 200",
        ])
            expect(badGates(gate(cond)), cond).toEqual([PAGER_ID]);
        for (const cond of [
            "entitlement.data?.enabled === false",
            "!entitlement.data?.enabled",
            "!(entitlement.data?.enabled ?? false)",
            "entitlement.data?.enabled == null",
            "entitlement.status !== 200",
        ])
            expect(badGates(gate(cond)), cond).toEqual([]);
    });

    it("RED 2: a gate-local function with the entitlement helper's name is not live (bound by import, not by name)", () => {
        const shadowed = [
            "export async function requirePagerDutyCreationEntitlement(): Promise<void> {",
            "    const getCanonicalIncidentIngestionEntitlement = async () => ({ data: { enabled: true } });",
            "    const entitlement = await getCanonicalIncidentIngestionEntitlement();",
            "    if (entitlement.data?.enabled !== true) { throw new Error('no'); }",
            "}",
            "",
        ].join("\n");
        expect(badGates(STUB + shadowed)).toEqual([PAGER_ID]);
        const redeclared = gate("entitlement.data?.enabled !== true").replace(
            "async function getCanonicalIncidentIngestionEntitlement() { return { data: { enabled: false } }; }",
            "const unrelated = 1;",
        );
        expect(badGates(redeclared)).toEqual([PAGER_ID]);
    });

    it("RED 3: a handler that casts a value through `as` is not inert (not_reachable needs no cast)", () => {
        const dir = scratch({
            "src/app/a/actions.ts": [
                '"use server";',
                "export async function castNumber() { const n = {} as unknown as number; return n + 1; }",
                "export async function satisfiesNumber() { const n = 1 satisfies number; return n + 1; }",
                "export async function nonNull(x: number) { return x! + 1; }",
                "export async function plain() { const n = 1; return n + 1; }",
                "",
            ].join("\n"),
        });
        try {
            const { actions } = discoverServerActionFiles(dir);
            const got = Object.fromEntries(
                actions.map((a) => [a.exportName, [a.cache, a.entitlement, a.credential]]),
            );
            for (const name of ["castNumber", "satisfiesNumber", "nonNull"])
                expect(got[name], name).toEqual(["limit", "limit", "limit"]);
            expect(got.plain).toEqual(["not_reachable", "not_reachable", "not_reachable"]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("RED 4: advisory scalars are type-checked even without the ops schema", () => {
        const b = baseline();
        const row = b.doc.rows[1] as Record<string, unknown>;
        row.resource_resolver = 0;
        row.current_state_cache_behavior = false;
        row.action = ["x"];
        row.token_shape = "bearer";
        const v = runGate(makeInputs(b)).filter((x) => x.rule === "schema_violation");
        const detail = v.map((x) => x.detail).join("\n");
        for (const field of [
            "resource_resolver",
            "current_state_cache_behavior",
            "action",
            "token_shape",
        ])
            expect(detail, field).toContain(field);
        const ok = baseline();
        expect(runGate(makeInputs(ok)).filter((x) => x.rule === "schema_violation")).toEqual([]);
    });
});

describe("gate_web_auth_profiles: the credential-classes schema is compiled with the schemas it references", () => {
    // ops credential-classes.schema.json `$ref`s jsonschema/endpoint-auth-profile.v1.schema.json, which `$ref`s the
    // endpoint-profile schema and jsonschema/principal.v1.schema.json. ajv resolves a `$ref` to another file only
    // through the schemas registered with it, by `$id`; a missing one is "can't resolve reference", a compile failure
    // that the gate reports as NOTHING validated. These fixtures keep that shape (a root, a referenced file under
    // jsonschema/, and a sibling that the referenced file reaches with `../`) without vendoring the ops files.
    const BASE = "https://example.test/contracts/auth/v1";
    const ROOT_SCHEMA = {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        $id: `${BASE}/credential-classes.schema.json`,
        type: "object",
        properties: {
            kind: { $ref: "jsonschema/target.v1.schema.json#/properties/kind" },
        },
    };
    const TARGET_SCHEMA = {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        $id: `${BASE}/jsonschema/target.v1.schema.json`,
        type: "object",
        properties: {
            kind: { $ref: "../sibling.schema.json#/$defs/kind" },
        },
    };
    const SIBLING_SCHEMA = {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        $id: `${BASE}/sibling.schema.json`,
        $defs: { kind: { enum: ["a", "b"] } },
    };

    function closedVocabulary(referenced: unknown[] | undefined, kind: string) {
        const b = baseline();
        return runGate(
            makeInputs(b, {
                credentialClassesDocument: { classes: [], kind },
                credentialClassesSchemaDocument: ROOT_SCHEMA,
                referencedSchemaDocuments: referenced,
            }),
        )
            .filter((v) => v.rule === "closed_vocabulary")
            .map((v) => v.detail)
            .join("\n");
    }

    it("compiles and validates once the referenced schemas are registered", () => {
        expect(closedVocabulary([SIBLING_SCHEMA, TARGET_SCHEMA], "a")).toBe("");
        expect(closedVocabulary([TARGET_SCHEMA, SIBLING_SCHEMA], "b")).toBe("");
    });

    it("the registered schemas are enforced, not just resolved: a value outside the referenced enum fails", () => {
        expect(closedVocabulary([SIBLING_SCHEMA, TARGET_SCHEMA], "z")).toContain(
            "must be equal to one of the allowed values",
        );
    });

    it("RED: nothing registered, the credential-classes schema cannot be compiled and says so", () => {
        const detail = closedVocabulary(undefined, "a");
        expect(detail).toContain(
            "schema could not be compiled, so NOTHING was validated against it",
        );
        expect(detail).toContain("jsonschema/target.v1.schema.json");
    });

    it("RED: the referenced file is registered but the file it reaches with ../ is not", () => {
        const detail = closedVocabulary([TARGET_SCHEMA], "a");
        expect(detail).toContain("NOTHING was validated");
        expect(detail).toContain("sibling.schema.json");
    });

    it("RED: the sibling is registered but the file under jsonschema/ is not", () => {
        const detail = closedVocabulary([SIBLING_SCHEMA], "a");
        expect(detail).toContain("NOTHING was validated");
        expect(detail).toContain("jsonschema/target.v1.schema.json");
    });

    it("RED: a schema registered twice is a stop, not a silent pick", () => {
        expect(closedVocabulary([SIBLING_SCHEMA, TARGET_SCHEMA, TARGET_SCHEMA], "a")).toContain(
            "NOTHING was validated",
        );
    });

    describe("loadReferencedSchemaDocuments reads jsonschema/ beside the credential-classes schema", () => {
        function withTree(files: Record<string, string>, run: (schemaPath: string) => void) {
            const dir = mkdtempSync(join(tmpdir(), "ref-schemas-"));
            try {
                for (const [rel, body] of Object.entries(files)) {
                    mkdirSync(join(dir, rel, ".."), { recursive: true });
                    writeFileSync(join(dir, rel), body);
                }
                run(join(dir, "credential-classes.schema.json"));
            } finally {
                rmSync(dir, { recursive: true, force: true });
            }
        }

        it("returns every *.schema.json under jsonschema/, sorted, and ignores other files", () => {
            withTree(
                {
                    "jsonschema/b.schema.json": JSON.stringify({ $id: "b" }),
                    "jsonschema/a.schema.json": JSON.stringify({ $id: "a" }),
                    "jsonschema/README.md": "not a schema",
                },
                (schemaPath) => {
                    const { documents, problems } = loadReferencedSchemaDocuments(schemaPath);
                    expect(problems).toEqual([]);
                    expect(documents).toEqual([{ $id: "a" }, { $id: "b" }]);
                },
            );
        });

        it("RED: a file that is not JSON, or not an object, is a problem naming it, never skipped", () => {
            withTree(
                {
                    "jsonschema/ok.schema.json": JSON.stringify({ $id: "ok" }),
                    "jsonschema/broken.schema.json": "{ not json",
                    "jsonschema/array.schema.json": "[1]",
                },
                (schemaPath) => {
                    const { documents, problems } = loadReferencedSchemaDocuments(schemaPath);
                    expect(documents).toEqual([{ $id: "ok" }]);
                    expect(problems.join("\n")).toContain("broken.schema.json");
                    expect(problems.join("\n")).toContain("array.schema.json: not a JSON object");
                },
            );
        });

        it("no jsonschema/ directory, or no schema path, is an empty set (a schema without references needs none)", () => {
            withTree({ "credential-classes.schema.json": "{}" }, (schemaPath) => {
                expect(loadReferencedSchemaDocuments(schemaPath)).toEqual({
                    documents: [],
                    problems: [],
                });
            });
            expect(loadReferencedSchemaDocuments(null)).toEqual({ documents: [], problems: [] });
        });
    });

    describe("main() reads the referenced schemas from disk (spawns the real script)", () => {
        const scriptPath = resolve(WEB_ROOT, "ci/gate_web_auth_profiles.ts");
        const tsxBin = resolve(WEB_ROOT, "node_modules/.bin/tsx");

        // CHAOS-15419: the gate is run on the fixture web root (buildGateFixture(); its controls are above).
        let fixture: GateFixture;
        beforeAll(() => {
            fixture = buildGateFixture();
        });
        afterAll(() => {
            if (fixture) rmSync(fixture.root, { recursive: true, force: true });
        });

        // The gate is run on the web inventory with an ops-shaped contract directory: only the credential-classes
        // schema is supplied (the other inputs are skipped by the explicit opt-out, which lists them), so the exit
        // status is decided by compiling that schema with its references. The class ids of the inventory are listed
        // so the closed-vocabulary check on the rows has nothing to say.
        function runCli(
            omit: string[],
            opts: { schemaFlag?: boolean; script?: string } = {},
        ): ReturnType<typeof spawnSync> {
            const doc = JSON.parse(
                readFileSync(
                    resolve(WEB_ROOT, "contracts/auth/v1/endpoint-profiles.web.json"),
                    "utf8",
                ),
            ) as { rows: { accepted_credential_classes?: unknown[] }[] };
            const ids = new Set<string>();
            for (const row of doc.rows) {
                for (const c of row.accepted_credential_classes ?? []) {
                    if (typeof c === "string") ids.add(c);
                    else if (
                        c &&
                        typeof c === "object" &&
                        typeof (c as { class_id?: unknown }).class_id === "string"
                    )
                        ids.add((c as { class_id: string }).class_id);
                }
            }
            const dir = mkdtempSync(join(tmpdir(), "cli-ref-"));
            try {
                const files: Record<string, unknown> = {
                    "credential-classes.schema.json": ROOT_SCHEMA,
                    "jsonschema/target.v1.schema.json": TARGET_SCHEMA,
                    [opts.schemaFlag
                        ? "endpoint-profile.schema.json"
                        : "jsonschema/sibling.schema.json"]: {
                        ...SIBLING_SCHEMA,
                        $id: `${BASE}/sibling.schema.json`,
                    },
                    "credential-classes.json": {
                        kind: "a",
                        classes: [...ids].map((class_id) => ({ class_id })),
                    },
                };
                for (const [rel, body] of Object.entries(files)) {
                    if (omit.includes(rel)) continue;
                    mkdirSync(join(dir, rel, ".."), { recursive: true });
                    writeFileSync(join(dir, rel), JSON.stringify(body));
                }
                const env = envWithout("CI", "GITHUB_ACTIONS");
                return spawnSync(
                    tsxBin,
                    [
                        opts.script ?? scriptPath,
                        "--root",
                        fixture.root,
                        "--profile",
                        fixture.profile,
                        "--credential-classes",
                        join(dir, "credential-classes.json"),
                        "--credential-classes-schema",
                        join(dir, "credential-classes.schema.json"),
                        ...(opts.schemaFlag
                            ? ["--schema", join(dir, "endpoint-profile.schema.json")]
                            : []),
                        "--allow-missing-contract-inputs",
                    ],
                    { cwd: fixture.root, encoding: "utf8", env },
                );
            } finally {
                rmSync(dir, { recursive: true, force: true });
            }
        }

        it("exits 0 when the schema's references resolve from jsonschema/ beside it", () => {
            const result = runCli([]);
            expect(result.stderr).not.toContain("NOTHING was validated");
            expect(result.status).toBe(0);
        }, 60_000);

        it("RED: exits 1 naming the reference when the file under jsonschema/ is missing", () => {
            const result = runCli(["jsonschema/target.v1.schema.json"]);
            expect(result.status).toBe(1);
            expect(result.stderr).toContain("NOTHING was validated");
            expect(result.stderr).toContain("jsonschema/target.v1.schema.json");
        }, 60_000);

        it("RED: exits 1 naming the reference when the file the referenced schema reaches is missing", () => {
            const result = runCli(["jsonschema/sibling.schema.json"]);
            expect(result.status).toBe(1);
            expect(result.stderr).toContain("NOTHING was validated");
            expect(result.stderr).toContain("sibling.schema.json");
        }, 60_000);

        it("exits 0 with --schema: the endpoint-profile schema the schema reaches is registered from that flag", () => {
            const result = runCli(["jsonschema/sibling.schema.json"], { schemaFlag: true });
            expect(result.stderr).not.toContain("NOTHING was validated");
            expect(result.status).toBe(0);
        }, 60_000);

        it("RED: without the --schema file the same run exits 1 naming the sibling", () => {
            const result = runCli(
                ["endpoint-profile.schema.json", "jsonschema/sibling.schema.json"],
                {
                    schemaFlag: true,
                },
            );
            expect(result.status).toBe(1);
            expect(result.stderr).toContain("NOTHING was validated");
            expect(result.stderr).toContain("sibling.schema.json");
        }, 60_000);

        it("RED: a gate that does not register the --schema document fails the --schema run", () => {
            const registration = "? [schemaDocument, ...referenced.documents]";
            const source = readFileSync(resolve(WEB_ROOT, "ci/gate_web_auth_profiles.ts"), "utf8");
            expect(
                source,
                "the registration line this plant removes is gone: re-derive the plant",
            ).toContain(registration);
            const mutated = resolve(
                WEB_ROOT,
                `ci/.gate_web_auth_profiles.mutated-${process.pid}.ts`,
            );
            writeFileSync(mutated, source.replace(registration, "? [...referenced.documents]"));
            try {
                const result = runCli(["jsonschema/sibling.schema.json"], {
                    schemaFlag: true,
                    script: mutated,
                });
                expect(result.status).toBe(1);
                expect(result.stderr).toContain("NOTHING was validated");
                expect(result.stderr).toContain("sibling.schema.json");
            } finally {
                rmSync(mutated, { force: true });
            }
        }, 60_000);
    });
});

describe("tests.yml: the ops contract sparse checkout lists the schema closure of credential-classes.schema.json", () => {
    // The gate compiles credential-classes.schema.json with every jsonschema/*.schema.json beside it registered. A
    // file the sparse checkout does not fetch is not registered, and once the pin reaches a schema that `$ref`s it,
    // the compile fails. Listing the closure here is what keeps a re-pin from being the first place that is noticed.
    const REQUIRED = [
        "contracts/auth/v1/endpoint-profile.schema.json",
        "contracts/auth/v1/credential-classes.json",
        "contracts/auth/v1/credential-classes.schema.json",
        "contracts/auth/v1/jsonschema/endpoint-auth-profile.v1.schema.json",
        "contracts/auth/v1/jsonschema/principal.v1.schema.json",
        "contracts/auth/v1/vocabulary/actions.v1.json",
        "contracts/ingress/v1/planes.json",
    ];

    function sparseCheckoutPaths(workflow: string): string[] {
        const lines = workflow.split("\n");
        const step = lines.findIndex((l) =>
            l.includes("name: Checkout pinned ops-owned auth contract"),
        );
        if (step === -1) return [];
        const start = lines.findIndex((l, i) => i > step && /^\s+sparse-checkout: \|\s*$/.test(l));
        if (start === -1) return [];
        const out: string[] = [];
        for (const line of lines.slice(start + 1)) {
            const m = /^\s+(contracts\/\S+)\s*$/.exec(line);
            if (!m) break;
            out.push(m[1]);
        }
        return out;
    }

    const workflowText = readFileSync(resolve(WEB_ROOT, ".github/workflows/tests.yml"), "utf8");

    it("lists every file of the closure", () => {
        expect(sparseCheckoutPaths(workflowText)).toEqual(expect.arrayContaining(REQUIRED));
    });

    it.each(REQUIRED)("RED: the same assertion fails when %s is dropped from the list", (path) => {
        const mutated = workflowText
            .split("\n")
            .filter((l) => l.trim() !== path)
            .join("\n");
        const listed = sparseCheckoutPaths(mutated);
        expect(listed.length).toBeGreaterThan(0);
        expect(REQUIRED.filter((p) => !listed.includes(p))).toEqual([path]);
    });
});

describe("run_tests.sh: the access-token corpus step runs the pinned action catalog parity cell", () => {
    // The parity cell skips without an ops root; it runs only because this step lists it with the
    // pinned checkout and the require flag. Dropping it from the command turns the cell back into a skip.
    const script = readFileSync(resolve(WEB_ROOT, "ci/run_tests.sh"), "utf8");
    const CELL = "src/lib/auth/platform/__tests__/actionTable.test.ts";

    function corpusCommandNames(text: string, cell: string): boolean {
        const start = text.indexOf("run_access_token_corpus() {");
        if (start === -1) return false;
        const end = text.indexOf("\n}\n", start);
        return (
            text
                .slice(start, end)
                .includes(`WEB_REQUIRE_ACCESS_TOKEN_CORPUS=1 pnpm exec vitest run`) &&
            text.slice(start, end).includes(cell)
        );
    }

    it("names the action table parity cell under the require flag", () => {
        expect(corpusCommandNames(script, CELL)).toBe(true);
    });

    it("RED: the same assertion fails when the cell is dropped from the command", () => {
        expect(corpusCommandNames(script.replace(` ${CELL}`, ""), CELL)).toBe(false);
    });
});

describe("tests.yml: the ops contract checkout is the ops repository at the pinned ref", () => {
    // A sparse list proves which files are fetched, not from where. The same step must check out
    // full-chaos/dev-health-ops at the sha the pin step read from ci/ops-contract.pin, into .ops-contract.
    const workflowText = readFileSync(resolve(WEB_ROOT, ".github/workflows/tests.yml"), "utf8");

    function checkoutProblems(workflow: string): string[] {
        const lines = workflow.split("\n");
        const stepIdx = lines.findIndex((l) =>
            l.includes("name: Checkout pinned ops-owned auth contract"),
        );
        if (stepIdx === -1) return ["the checkout step is missing"];
        const stepLines: string[] = [];
        for (const line of lines.slice(stepIdx + 1)) {
            if (/^\s+- /.test(line)) break;
            stepLines.push(line);
        }
        const withValue = (key: string): string | null => {
            const line = stepLines.find((l) => new RegExp(`^\\s+${key}:\\s`).test(l));
            return line ? line.replace(new RegExp(`^\\s+${key}:\\s*`), "").trim() : null;
        };
        const problems: string[] = [];
        if (withValue("repository") !== "full-chaos/dev-health-ops") {
            problems.push(
                `repository is ${withValue("repository")}, want full-chaos/dev-health-ops`,
            );
        }
        if (withValue("ref") !== "${{ steps.ops-contract-pin.outputs.sha }}") {
            problems.push(`ref is ${withValue("ref")}, want the pin step's sha output`);
        }
        if (withValue("path") !== ".ops-contract") {
            problems.push(`path is ${withValue("path")}, want .ops-contract`);
        }
        const pinStep = lines.findIndex((l) => /^\s+id: ops-contract-pin\s*$/.test(l));
        const pinRun = pinStep === -1 ? "" : lines.slice(pinStep, pinStep + 4).join("\n");
        if (!pinRun.includes("ci/ops-contract.pin")) {
            problems.push("the pin step does not read ci/ops-contract.pin");
        }
        return problems;
    }

    it("checks out full-chaos/dev-health-ops at the pin's sha into .ops-contract", () => {
        expect(checkoutProblems(workflowText)).toEqual([]);
    });

    it.each([
        [
            "the repository is another one",
            "repository: full-chaos/dev-health-ops",
            "repository: someone/else",
            "repository is someone/else",
            "name: Checkout pinned ops-owned auth contract",
        ],
        [
            "the ref floats on main",
            "ref: ${{ steps.ops-contract-pin.outputs.sha }}",
            "ref: main",
            "ref is main",
            "name: Checkout pinned ops-owned auth contract",
        ],
        [
            "the checkout path changes",
            "path: .ops-contract",
            "path: .ops-other",
            "path is .ops-other",
            "name: Checkout pinned ops-owned auth contract",
        ],
        [
            "the pin step reads another file",
            "ci/ops-contract.pin",
            "ci/other.pin",
            "the pin step does not read ci/ops-contract.pin",
            "id: ops-contract-pin",
        ],
    ])("RED: %s", (_label, from, to, expected, marker) => {
        const at = workflowText.indexOf(marker);
        const edit = workflowText.indexOf(from, at);
        expect(edit, `the line this plant edits is gone from the step: ${from}`).toBeGreaterThan(
            at,
        );
        const problems = checkoutProblems(
            workflowText.slice(0, edit) + to + workflowText.slice(edit + from.length),
        );
        expect(problems.join("\n")).toContain(expected);
    });

    it("RED: a checkout step without a ref line is reported", () => {
        const mutated = workflowText
            .split("\n")
            .filter((l) => l.trim() !== "ref: ${{ steps.ops-contract-pin.outputs.sha }}")
            .join("\n");
        expect(checkoutProblems(mutated).join("\n")).toContain("ref is null");
    });
});
