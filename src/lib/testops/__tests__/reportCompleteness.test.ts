import { describe, expect, it } from "vitest";

import { incompleteDayNote } from "../reportCompleteness";

const counts = (
    reportRuns: number,
    partialRuns: number,
    unmarkedRuns: number,
    unmeasuredDays: number,
) => ({
    reportRuns,
    partialRuns,
    unmarkedRuns,
    unmeasuredDays,
});

describe("incompleteDayNote (CHAOS-14845)", () => {
    it("names the partial runs of the day", () => {
        expect(
            incompleteDayNote({
                date: "2026-01-02",
                value: 97,
                reportCompleteness: counts(4, 1, 0, 0),
            }),
        ).toBe("Incomplete: 1 of 4 runs partial");
    });

    it("names unmarked runs and unmeasured repository days, singular and plural", () => {
        expect(
            incompleteDayNote({
                date: "2026-01-03",
                value: 99,
                reportCompleteness: counts(3, 0, 1, 1),
            }),
        ).toBe("Incomplete: 1 of 3 runs not known to be complete, 1 repository day not measured");
        expect(
            incompleteDayNote({
                date: "2026-01-04",
                value: 99,
                reportCompleteness: counts(0, 0, 0, 2),
            }),
        ).toBe("Incomplete: 2 repository days not measured");
    });

    it("gives no note for a complete day, a bucket without the counts, or a null (not applicable) field", () => {
        expect(
            incompleteDayNote({
                date: "2026-01-05",
                value: 99,
                reportCompleteness: counts(5, 0, 0, 0),
            }),
        ).toBeUndefined();
        expect(incompleteDayNote({ date: "2026-01-05", value: 99 })).toBeUndefined();
        expect(
            incompleteDayNote({ date: "2026-01-05", value: 99, reportCompleteness: null }),
        ).toBeUndefined();
    });

    it("still notes a day whose value is missing (a gap stays a gap; the note is not a value)", () => {
        expect(
            incompleteDayNote({
                date: "2026-01-06",
                value: null,
                reportCompleteness: counts(2, 2, 0, 0),
            }),
        ).toBe("Incomplete: 2 of 2 runs partial");
    });
});
