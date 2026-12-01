import type { TimeseriesResult } from "@/lib/graphql/schemas/analytics";

import { seriesForScope } from "./aggregateSeries";

/** The five run-count measures of the Pipelines counts line (served as ORG series, one bucket per day). */
export const PIPELINE_RUN_COUNT_MEASURES = [
    "PIPELINE_COMPLETED_RUNS",
    "PIPELINE_CANCELLED_RUNS",
    "PIPELINE_SKIPPED_RUNS",
    "PIPELINE_UNFINISHED_RUNS",
    "PIPELINE_UNFINISHED_STALE_RUNS",
] as const;

/** Run counts of the window. `null` = not reported (no series, or a day with no stored count); never 0. */
export type PipelineRunCounts = {
    completed: number | null;
    cancelled: number | null;
    skipped: number | null;
    unfinished: number | null;
    /** The part of `unfinished` that was not re-read in 6 hours and may be finished. */
    unfinishedStale: number | null;
};

/** The count read failed (for example the API does not serve the measures yet): the page shows no counts line. */
export type PipelineRunCountsState = { counts: PipelineRunCounts } | { unavailable: true };

function windowTotal(timeseries: TimeseriesResult[], measure: string): number | null {
    const buckets = seriesForScope(timeseries, measure)?.buckets;
    if (!buckets || buckets.length === 0) return null;
    let total = 0;
    for (const bucket of buckets) {
        // One day without a stored count makes the window count unknown; a partial sum would read low.
        if (bucket.value === null) return null;
        total += bucket.value;
    }
    return total;
}

/** The window total of each count: the sum of the days of one served ORG series. */
export function buildPipelineRunCounts(timeseries: TimeseriesResult[]): PipelineRunCounts {
    return {
        completed: windowTotal(timeseries, "PIPELINE_COMPLETED_RUNS"),
        cancelled: windowTotal(timeseries, "PIPELINE_CANCELLED_RUNS"),
        skipped: windowTotal(timeseries, "PIPELINE_SKIPPED_RUNS"),
        unfinished: windowTotal(timeseries, "PIPELINE_UNFINISHED_RUNS"),
        unfinishedStale: windowTotal(timeseries, "PIPELINE_UNFINISHED_STALE_RUNS"),
    };
}

/** True when the answer served at least one count series; no series at all draws no line. */
export function hasRunCountsData(timeseries: TimeseriesResult[]): boolean {
    return PIPELINE_RUN_COUNT_MEASURES.some((m) => seriesForScope(timeseries, m) !== undefined);
}
