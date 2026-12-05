import type { TimeseriesBucket } from "@/lib/graphql/schemas/analytics";

type ReportCompleteness = NonNullable<TimeseriesBucket["reportCompleteness"]>;

/**
 * The note of served report completeness counts whose runs are not known to be complete; undefined for counts with
 * no partial run, no unmarked run and no unmeasured repository day, and for counts that are not served. The value
 * the counts stand behind is never changed by it.
 */
export function incompleteNote(c: ReportCompleteness | null | undefined): string | undefined {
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

/** The note of a day whose runs are not known to be complete, from the served reportCompleteness of the bucket. */
export function incompleteDayNote(bucket: TimeseriesBucket): string | undefined {
    return incompleteNote(bucket.reportCompleteness);
}

/** A caption with the note of its counts after it, or the caption alone. */
export function withIncompleteNote(
    caption: string,
    c: ReportCompleteness | null | undefined,
): string {
    const note = incompleteNote(c);
    return note ? `${caption} · ${note}` : caption;
}
