import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ auth: vi.fn().mockResolvedValue(null) }));

import { graphqlFetch } from "@/lib/graphql/server";
import {
    TESTOPS_COVERAGE_QUERY,
    TESTOPS_PIPELINE_QUERY,
    TESTOPS_RISK_QUERY,
    TESTOPS_TEST_WINDOW_QUERY,
} from "../queries";

// The exact `query` string the real client puts on the wire (the cache exchange adds
// __typename). The API registers these texts, so a change here needs an API registration first.
// PRE-ROLL (CHAOS-13869): filterEmptyReason is registered by the ops change (CHAOS-13868); this build merges after that roll.
// PRE-ROLL (CHAOS-14845): the pipeline text with reportCompleteness on each bucket is registered by the ops change first.
async function wireQuery(document: string): Promise<string> {
    const bodies: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        if (init?.body) bodies.push(String(init.body));
        else bodies.push(String(new URL(String(input)).searchParams.get("query")));
        return new Response(
            JSON.stringify({ data: { analytics: { timeseries: [], breakdowns: [] } } }),
            {
                status: 200,
                headers: { "content-type": "application/json" },
            },
        );
    });
    await graphqlFetch(document, { orgId: "o", batch: {} }, { orgId: "o" });
    fetchSpy.mockRestore();
    expect(bodies).toHaveLength(1);
    const raw = bodies[0];
    try {
        return (JSON.parse(raw) as { query: string }).query;
    } catch {
        return raw;
    }
}

const PIPELINE_WIRE =
    "query TestOpsPipeline($orgId: String!, $batch: AnalyticsRequestInput!) {\n  analytics(orgId: $orgId, batch: $batch) {\n    timeseries {\n      dimension\n      dimensionValue\n      scope\n      measure\n      buckets {\n        date\n        value\n        reportCompleteness {\n          reportRuns\n          partialRuns\n          unmarkedRuns\n          unmeasuredDays\n          __typename\n        }\n        __typename\n      }\n      __typename\n    }\n    breakdowns {\n      dimension\n      measure\n      items {\n        key\n        value\n        __typename\n      }\n      __typename\n    }\n    filterEmptyReason\n    __typename\n  }\n}";
const COVERAGE_WIRE =
    "query TestOpsCoverage($orgId: String!, $batch: AnalyticsRequestInput!) {\n  analytics(orgId: $orgId, batch: $batch) {\n    timeseries {\n      dimension\n      dimensionValue\n      scope\n      measure\n      buckets {\n        date\n        value\n        __typename\n      }\n      __typename\n    }\n    breakdowns {\n      dimension\n      measure\n      items {\n        key\n        value\n        label\n        __typename\n      }\n      __typename\n    }\n    filterEmptyReason\n    __typename\n  }\n}";
// The ops registered texts (internal/queryapi/server/query_route.go registeredTestopsTestWindowDocument and
// registeredTestopsRiskDocument): they select the report completeness of the runs behind the rates (CHAOS-14944).
const TEST_WINDOW_WIRE =
    "query TestOpsTestWindow($orgId: String!, $input: TestOpsTestWindowInput!) {\n  testopsTestWindow(orgId: $orgId, input: $input) {\n    sinceDate\n    untilDate\n    coverage {\n      completedRuns\n      runsWithTests\n      sharePct\n      __typename\n    }\n    cases {\n      passed\n      failed\n      skipped\n      quarantined\n      total\n      __typename\n    }\n    passRatePct\n    failureRatePct\n    flakeRatePct\n    filterEmptyReason\n    reportCompleteness {\n      reportRuns\n      partialRuns\n      unmarkedRuns\n      unmeasuredDays\n      __typename\n    }\n    __typename\n  }\n}";
const RISK_WIRE =
    "query TestOpsRisk($orgId: String!, $input: TestOpsRiskInput!) {\n  testopsRisk(orgId: $orgId, input: $input) {\n    releaseConfidence\n    releaseConfidencePartial\n    releaseConfidenceUnknownFactors\n    qualityDragHours\n    pipelineStability\n    timeseries {\n      date\n      riskScore\n      __typename\n    }\n    qualityDragBreakdown {\n      category\n      hours\n      __typename\n    }\n    qualityDragPartial\n    quadrantData {\n      id\n      name\n      pipelineSuccessRate\n      testPassRate\n      __typename\n    }\n    confidenceSpark {\n      ts\n      value\n      __typename\n    }\n    confidenceDelta\n    dragSpark {\n      ts\n      value\n      __typename\n    }\n    dragDelta\n    stabilitySpark {\n      ts\n      value\n      __typename\n    }\n    stabilityDelta\n    filterEmptyReason\n    testReportCompleteness {\n      reportRuns\n      partialRuns\n      unmarkedRuns\n      unmeasuredDays\n      __typename\n    }\n    __typename\n  }\n}";

describe("TestOps wire documents (CHAOS-9738)", () => {
    afterEach(() => vi.restoreAllMocks());

    it("pipeline selects scope in timeseries on the wire", async () => {
        const q = await wireQuery(TESTOPS_PIPELINE_QUERY);
        expect(q).toBe(PIPELINE_WIRE);
        expect(q).toMatch(/dimensionValue\s+scope\s+measure/);
    });

    it("coverage selects scope in timeseries on the wire", async () => {
        const q = await wireQuery(TESTOPS_COVERAGE_QUERY);
        expect(q).toBe(COVERAGE_WIRE);
        expect(q).toMatch(/dimensionValue\s+scope\s+measure/);
    });

    it("test window sends the registered text, which selects reportCompleteness", async () => {
        const q = await wireQuery(TESTOPS_TEST_WINDOW_QUERY);
        expect(q).toBe(TEST_WINDOW_WIRE);
        expect(q).toMatch(
            /filterEmptyReason\s+reportCompleteness \{\s+reportRuns\s+partialRuns\s+unmarkedRuns\s+unmeasuredDays/,
        );
    });

    it("risk sends the registered text, which selects testReportCompleteness", async () => {
        const q = await wireQuery(TESTOPS_RISK_QUERY);
        expect(q).toBe(RISK_WIRE);
        expect(q).toMatch(
            /filterEmptyReason\s+testReportCompleteness \{\s+reportRuns\s+partialRuns\s+unmarkedRuns\s+unmeasuredDays/,
        );
    });
});
