import type { TimeseriesBucket } from "@/lib/graphql/schemas/analytics";

/**
 * The note of a day whose runs are not known to be complete, from the served reportCompleteness of the bucket;
 * undefined for a day with no partial run, no unmarked run and no unmeasured repository day, and for a bucket served
 * without the counts. The chart value of the day is never changed by it.
 */
export function incompleteDayNote(bucket: TimeseriesBucket): string | undefined {
    const c = bucket.reportCompleteness;
    if (!c) return undefined;
    const parts: string[] = [];
    if (c.partialRuns > 0) parts.push(`${c.partialRuns} of ${c.reportRuns} runs partial`);
    if (c.unmarkedRuns > 0)
        parts.push(`${c.unmarkedRuns} of ${c.reportRuns} runs not known to be complete`);
    if (c.unmeasuredDays > 0) {
        parts.push(
            `${c.unmeasuredDays} repository ${c.unmeasuredDays === 1 ? "day" : "days"} not measured`,
        );
    }
    return parts.length ? `Incomplete: ${parts.join(", ")}` : undefined;
}
