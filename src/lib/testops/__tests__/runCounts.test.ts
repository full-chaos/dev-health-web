import { describe, expect, it } from "vitest";

import { buildPipelineRunCounts, hasRunCountsData } from "../runCounts";

const org = (measure: string, values: Array<number | null>) => ({
    dimension: "TEAM",
    dimensionValue: "all",
    scope: "ORG" as const,
    measure,
    buckets: values.map((value, i) => ({ date: `2026-09-0${i + 1}`, value })),
});

describe("pipeline run counts", () => {
    it("sums the days of each ORG series", () => {
        const ts = [
            org("PIPELINE_COMPLETED_RUNS", [10, 30]),
            org("PIPELINE_CANCELLED_RUNS", [1, 2]),
            org("PIPELINE_SKIPPED_RUNS", [0, 0]),
            org("PIPELINE_UNFINISHED_RUNS", [2, 3]),
            org("PIPELINE_UNFINISHED_STALE_RUNS", [1, 1]),
        ];
        expect(buildPipelineRunCounts(ts)).toEqual({
            completed: 40,
            cancelled: 3,
            skipped: 0,
            unfinished: 5,
            unfinishedStale: 2,
        });
    });

    it("a null day or a missing series is null, never 0", () => {
        const ts = [
            org("PIPELINE_COMPLETED_RUNS", [10, 30]),
            org("PIPELINE_SKIPPED_RUNS", [1, null]),
        ];
        const counts = buildPipelineRunCounts(ts);
        expect(counts.skipped).toBeNull();
        expect(counts.cancelled).toBeNull();
        expect(hasRunCountsData(ts)).toBe(true);
        expect(hasRunCountsData([])).toBe(false);
    });
});
