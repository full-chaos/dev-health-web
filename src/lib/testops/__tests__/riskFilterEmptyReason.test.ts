import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ auth: vi.fn().mockResolvedValue(null) }));

import { graphqlFetch } from "@/lib/graphql/server";
import { TESTOPS_RISK_QUERY } from "../queries";
import { mapRiskMetricsPayload } from "../risk-metrics";

const base = {
    timeseries: [],
    qualityDragBreakdown: [],
    quadrantData: [],
    confidenceSpark: [],
    dragSpark: [],
    stabilitySpark: [],
};

describe("testopsRisk filterEmptyReason (CHAOS-14766)", () => {
    afterEach(() => vi.restoreAllMocks());

    it("the registered document selects filterEmptyReason after stabilityDelta, as on the wire", async () => {
        const bodies: string[] = [];
        vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
            bodies.push(
                init?.body
                    ? String(init.body)
                    : String(new URL(String(input)).searchParams.get("query")),
            );
            return new Response(JSON.stringify({ data: { testopsRisk: {} } }), {
                status: 200,
                headers: { "content-type": "application/json" },
            });
        });
        await graphqlFetch(TESTOPS_RISK_QUERY, { orgId: "o", input: {} }, { orgId: "o" });
        let q = bodies[0];
        try {
            q = (JSON.parse(q) as { query: string }).query;
        } catch {
            // GET form: the raw query string
        }
        expect(q).toMatch(/stabilityDelta\n\s+filterEmptyReason\n\s+testReportCompleteness \{/);
    });

    it("maps the served reason", () => {
        const mapped = mapRiskMetricsPayload({
            ...base,
            filterEmptyReason: "team_owns_no_repository",
        });
        expect(mapped?.filter_empty_reason).toBe("team_owns_no_repository");
    });

    it("control: an absent or null reason maps to undefined", () => {
        expect(mapRiskMetricsPayload(base)?.filter_empty_reason).toBeUndefined();
        expect(
            mapRiskMetricsPayload({ ...base, filterEmptyReason: null })?.filter_empty_reason,
        ).toBeUndefined();
    });
});
