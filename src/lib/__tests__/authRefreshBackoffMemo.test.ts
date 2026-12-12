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

describe("CHAOS-15260 the refresh back-off memo", () => {
    it("the key is the SHA-256 (hex) of the refresh token; no token is kept in a key or a value", async () => {
        const kept = {
            until: NOW + FIVE_MIN + 120_000,
            error: "refresh_unavailable",
            failures: 2,
        } as const;
        await keepRefreshBackoff(["refresh-unit-1", "refresh-unit-1-rotated"], kept, NOW);

        expect([...memo().keys()]).toEqual([
            sha256("refresh-unit-1"),
            sha256("refresh-unit-1-rotated"),
        ]);
        expect([...memo().values()]).toEqual([kept, kept]);
        expect(JSON.stringify([...memo().entries()])).not.toContain("refresh-unit-1");
    });

    it("an entry is held up to until - 5 min (the retry time), not after it, and is deleted only once past until", async () => {
        const until = NOW + FIVE_MIN + 120_000;
        await keepRefreshBackoff(["refresh-unit-1"], backoff(until), NOW);

        expect(await heldRefreshBackoff("refresh-unit-1", until - FIVE_MIN)).toEqual(
            backoff(until),
        );
        expect(await heldRefreshBackoff("refresh-unit-1", until - FIVE_MIN + 1)).toBeUndefined();
        expect(memo().size, "inside [retry time, until] the entry stays").toBe(1);
        expect(await heldRefreshBackoff("refresh-unit-1", until)).toBeUndefined();
        expect(memo().size).toBe(1);
        expect(await heldRefreshBackoff("refresh-unit-1", until + 1)).toBeUndefined();
        expect(memo().size, "past until the read deletes the entry").toBe(0);
    });

    it("another refresh token is not held by the first one's entry", async () => {
        await keepRefreshBackoff(["refresh-unit-1"], backoff(NOW + FIVE_MIN + 120_000), NOW);
        expect(await heldRefreshBackoff("refresh-unit-2", NOW)).toBeUndefined();
    });

    it("forget deletes the entry", async () => {
        await keepRefreshBackoff(["refresh-unit-1"], backoff(NOW + FIVE_MIN + 120_000), NOW);
        await forgetRefreshBackoff("refresh-unit-1");
        expect(memo().size).toBe(0);
        expect(await heldRefreshBackoff("refresh-unit-1", NOW)).toBeUndefined();
    });

    it("the default cap is 10 000 entries", () => {
        expect(REFRESH_BACKOFF_MEMO_MAX).toBe(10_000);
    });

    it("at the cap a new entry evicts the oldest insertion", async () => {
        setRefreshBackoffMemoLimitForTests(3);
        for (const n of [1, 2, 3, 4]) {
            await keepRefreshBackoff([`refresh-unit-${n}`], backoff(NOW + FIVE_MIN + 600_000), NOW);
        }
        expect([...memo().keys()]).toEqual([2, 3, 4].map((n) => sha256(`refresh-unit-${n}`)));
    });

    it("at the cap the expired entries are dropped before a live one is evicted", async () => {
        setRefreshBackoffMemoLimitForTests(3);
        await keepRefreshBackoff(["refresh-unit-1"], backoff(NOW + FIVE_MIN + 600_000), NOW);
        await keepRefreshBackoff(["refresh-unit-2"], backoff(NOW + 1_000), NOW);
        await keepRefreshBackoff(["refresh-unit-3"], backoff(NOW + FIVE_MIN + 600_000), NOW);
        await keepRefreshBackoff(
            ["refresh-unit-4"],
            backoff(NOW + FIVE_MIN + 600_000),
            NOW + 2_000,
        );
        expect([...memo().keys()]).toEqual([1, 3, 4].map((n) => sha256(`refresh-unit-${n}`)));
    });

    it("keeping a token again makes it the newest insertion", async () => {
        setRefreshBackoffMemoLimitForTests(2);
        await keepRefreshBackoff(["refresh-unit-1"], backoff(NOW + FIVE_MIN + 600_000), NOW);
        await keepRefreshBackoff(["refresh-unit-2"], backoff(NOW + FIVE_MIN + 600_000), NOW);
        await keepRefreshBackoff(["refresh-unit-1"], backoff(NOW + FIVE_MIN + 700_000), NOW);
        await keepRefreshBackoff(["refresh-unit-3"], backoff(NOW + FIVE_MIN + 600_000), NOW);
        expect([...memo().keys()]).toEqual([1, 3].map((n) => sha256(`refresh-unit-${n}`)));
    });
});
