import { readFileSync } from "node:fs";
import path from "node:path";

import { buildSchema, isObjectType } from "graphql";
import { describe, expect, it } from "vitest";

import { sha256Trim, wireForm } from "../../../../scripts/graphql-wire-parity";
import { COMPOUNDING_RISK_QUERY, HOME_QUERY } from "../queries";

const fixture = (name: string): string =>
    readFileSync(path.join(__dirname, "fixtures/wire", name), "utf8");

// CHAOS-9078: the backend accepts a document only when sha256(trim(text)) is a registered text.
// The fixtures are the registered texts, copied byte for byte from the backend wire capture.
describe("registered document texts", () => {
    it("Home wire text equals the captured text", () => {
        expect(wireForm(HOME_QUERY).trim()).toBe(fixture("home_captured.graphql").trim());
        expect(sha256Trim(wireForm(HOME_QUERY))).toBe(
            "67b0b7e3c4cb0a88b1a842b384b4f62118971edbca8129cd83090733805ae0d9",
        );
    });

    it("compounding risk wire text equals the captured text", () => {
        expect(wireForm(COMPOUNDING_RISK_QUERY).trim()).toBe(
            fixture("compoundingrisk_captured.graphql").trim(),
        );
        expect(sha256Trim(wireForm(COMPOUNDING_RISK_QUERY))).toBe(
            "a1d32505ceafeb0f1a8c66306591b7fd60d0830bc945ac81ea7df44af8ed8665",
        );
    });
});

describe("schema copy coverage and repoFilterApplied (CHAOS-9078)", () => {
    const schema = buildSchema(readFileSync(path.join(__dirname, "../schema.graphql"), "utf8"));
    const typeOf = (type: string, field: string): string | undefined => {
        const t = schema.getType(type);
        return t && isObjectType(t) ? t.getFields()[field]?.type.toString() : undefined;
    };

    it.each([
        ["CompoundingRiskPoint", "coverage"],
        ["HomeSignal", "coverage"],
        ["MetricDelta", "repoFilterApplied"],
        ["HomeSignal", "repoFilterApplied"],
        ["CompoundingRiskComponents", "mergedPrs30d"],
        ["CompoundingRiskComponents", "reviewedPrs30d"],
        ["CompoundingRiskComponents", "reviewShare30d"],
    ])("%s.%s is served and nullable", (type, field) => {
        expect(typeOf(type, field)).toBe(field === "repoFilterApplied" ? "Boolean" : "Float");
    });
});
