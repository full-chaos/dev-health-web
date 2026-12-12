import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";

import {
    forgetRefreshBackoff,
    heldRefreshBackoff,
    keepRefreshBackoff,
    REFRESH_BACKOFF_MEMO_MAX,
    resetRefreshBackoffMemoForTests,
    setRefreshBackoffMemoLimitForTests,
} from "@/lib/authRefreshBackoffMemo";
import { processMemo } from "@/lib/processMemo";

const FIVE_MIN = 5 * 60 * 1000;
const NOW = 1_700_000_000_000;
const memo = () => processMemo<unknown>("authRefreshBackoffMemo");
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const backoff = (until: number) => ({ until, error: "refresh_rate_limited" as const, failures: 1 });

beforeEach(() => {
    resetRefreshBackoffMemoForTests();
});

describe("the refresh back-off memo", () => {
    it("the key is the SHA-256 (hex) of the refresh token; no token is kept in a key or a value", () => {
        const kept = {
            until: NOW + FIVE_MIN + 120_000,
            error: "refresh_unavailable",
            failures: 2,
        } as const;
        keepRefreshBackoff(["refresh-unit-1", "refresh-unit-1-rotated"], kept, NOW);

        expect([...memo().keys()]).toEqual([
            sha256("refresh-unit-1"),
            sha256("refresh-unit-1-rotated"),
        ]);
        expect([...memo().values()]).toEqual([kept, kept]);
        expect(JSON.stringify([...memo().entries()])).not.toContain("refresh-unit-1");
    });

    it("an entry is held up to until - 5 min (the retry time); a read after it deletes the entry", () => {
        const until = NOW + FIVE_MIN + 120_000;
        keepRefreshBackoff(["refresh-unit-1"], backoff(until), NOW);

        expect(heldRefreshBackoff("refresh-unit-1", until - FIVE_MIN)).toEqual(backoff(until));
        expect(memo().size).toBe(1);
        expect(heldRefreshBackoff("refresh-unit-1", until - FIVE_MIN + 1)).toBeUndefined();
        expect(
            memo().size,
            "past the retry time the entry can never be held: the read deletes it",
        ).toBe(0);
    });

    it("another refresh token is not held by the first one's entry", () => {
        keepRefreshBackoff(["refresh-unit-1"], backoff(NOW + FIVE_MIN + 120_000), NOW);
        expect(heldRefreshBackoff("refresh-unit-2", NOW)).toBeUndefined();
    });

    it("forget deletes the entry", () => {
        keepRefreshBackoff(["refresh-unit-1"], backoff(NOW + FIVE_MIN + 120_000), NOW);
        forgetRefreshBackoff("refresh-unit-1");
        expect(memo().size).toBe(0);
        expect(heldRefreshBackoff("refresh-unit-1", NOW)).toBeUndefined();
    });

    it("the default cap is 10 000 entries", () => {
        expect(REFRESH_BACKOFF_MEMO_MAX).toBe(10_000);
    });

    it("at the cap a new entry evicts the oldest insertion", () => {
        setRefreshBackoffMemoLimitForTests(3);
        for (const n of [1, 2, 3, 4]) {
            keepRefreshBackoff([`refresh-unit-${n}`], backoff(NOW + FIVE_MIN + 600_000), NOW);
        }
        expect([...memo().keys()]).toEqual([2, 3, 4].map((n) => sha256(`refresh-unit-${n}`)));
    });

    it("at the cap the expired entries are dropped before a live one is evicted", () => {
        setRefreshBackoffMemoLimitForTests(3);
        keepRefreshBackoff(["refresh-unit-1"], backoff(NOW + FIVE_MIN + 600_000), NOW);
        keepRefreshBackoff(["refresh-unit-2"], backoff(NOW + 1_000), NOW);
        keepRefreshBackoff(["refresh-unit-3"], backoff(NOW + FIVE_MIN + 600_000), NOW);
        keepRefreshBackoff(["refresh-unit-4"], backoff(NOW + FIVE_MIN + 600_000), NOW + 2_000);
        expect([...memo().keys()]).toEqual([1, 3, 4].map((n) => sha256(`refresh-unit-${n}`)));
    });

    it("keeping a token again with an earlier deadline makes it the newest insertion", () => {
        setRefreshBackoffMemoLimitForTests(2);
        keepRefreshBackoff(["refresh-unit-1"], backoff(NOW + FIVE_MIN + 600_000), NOW);
        keepRefreshBackoff(["refresh-unit-2"], backoff(NOW + FIVE_MIN + 600_000), NOW);
        keepRefreshBackoff(["refresh-unit-1"], backoff(NOW + FIVE_MIN + 500_000), NOW);
        keepRefreshBackoff(["refresh-unit-3"], backoff(NOW + FIVE_MIN + 600_000), NOW);
        expect([...memo().keys()]).toEqual([1, 3].map((n) => sha256(`refresh-unit-${n}`)));
    });
});

describe("the refresh back-off memo keeps the earlier deadline while an entry is held", () => {
    const kept = (until: number, failures: number) =>
        ({ until, error: "refresh_unavailable", failures }) as const;

    it("a second keep with a later deadline, while the entry is held, keeps the earlier deadline and its failure count", () => {
        keepRefreshBackoff(["refresh-unit-1"], kept(NOW + FIVE_MIN + 60_000, 1), NOW);
        keepRefreshBackoff(["refresh-unit-1"], kept(NOW + FIVE_MIN + 600_000, 2), NOW);
        expect(heldRefreshBackoff("refresh-unit-1", NOW)).toEqual(kept(NOW + FIVE_MIN + 60_000, 1));
    });

    it("control: a second keep with an earlier deadline replaces the held entry", () => {
        keepRefreshBackoff(["refresh-unit-1"], kept(NOW + FIVE_MIN + 600_000, 1), NOW);
        keepRefreshBackoff(["refresh-unit-1"], kept(NOW + FIVE_MIN + 60_000, 2), NOW);
        expect(heldRefreshBackoff("refresh-unit-1", NOW)).toEqual(kept(NOW + FIVE_MIN + 60_000, 2));
    });

    it("control: a keep after the retry time of the old entry replaces it", () => {
        keepRefreshBackoff(["refresh-unit-1"], kept(NOW + FIVE_MIN + 60_000, 1), NOW);
        const later = NOW + 60_000 + 1;
        keepRefreshBackoff(["refresh-unit-1"], kept(later + FIVE_MIN + 600_000, 2), later);
        expect(heldRefreshBackoff("refresh-unit-1", later)).toEqual(
            kept(later + FIVE_MIN + 600_000, 2),
        );
    });
});

describe("the refresh back-off memo bound drops entries that can never be held", () => {
    it("at the cap an entry past its retry time (but not past until) is dropped before a held one is evicted", () => {
        setRefreshBackoffMemoLimitForTests(3);
        keepRefreshBackoff(["refresh-unit-1"], backoff(NOW + FIVE_MIN + 600_000), NOW);
        keepRefreshBackoff(["refresh-unit-2"], backoff(NOW + FIVE_MIN + 10_000), NOW);
        keepRefreshBackoff(["refresh-unit-3"], backoff(NOW + FIVE_MIN + 600_000), NOW);
        // refresh-unit-2 is past its retry time (until - 5 min) and still before its until.
        keepRefreshBackoff(["refresh-unit-4"], backoff(NOW + FIVE_MIN + 600_000), NOW + 10_001);
        expect([...memo().keys()]).toEqual([1, 3, 4].map((n) => sha256(`refresh-unit-${n}`)));
    });
});
