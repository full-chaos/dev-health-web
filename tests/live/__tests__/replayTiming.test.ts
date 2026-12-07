import { describe, expect, it } from "vitest";

import { ENDED_TTL_SECONDS, REFRESH_IDLE_TTL_SECONDS } from "../../../src/lib/sessionTiming";
import { markTtlCheckAtMs, replayPlan } from "../replayTiming";

/** An access token with these iat / exp claims (the payload is decoded, never verified, by refreshSkewMs). */
function tokenWith(iatS: number, expS: number): string {
    const payload = Buffer.from(JSON.stringify({ iat: iatS, exp: expS })).toString("base64url");
    return `h.${payload}.s`;
}

const T0 = Date.UTC(2026, 11, 7, 2, 0, 0);
const BUDGET_MS = 300_000;

describe("the forced-refresh replayed-cookie cell's schedule (CHAOS-15090)", () => {
    // The venue pair: AUTH_ACCESS_TOKEN_LIFETIME=6m, issued at sign-in; the sign-out follows about 10 s later.
    const venue = {
        signedInAtMs: T0,
        signedOutAtMs: T0 + 10_000,
        expiresAtMs: T0 + 360_000,
        accessToken: tokenWith(T0 / 1000, T0 / 1000 + 360),
        budgetMs: BUDGET_MS,
    };

    it("RED-1: the 6 min venue pair is replayed after its refresh is due (exp - min(5 min, 3 min) = 180 s after issue), by 5 s", () => {
        const plan = replayPlan(venue);
        expect(plan.dueMs).toBe(T0 + 180_000);
        expect(plan.replayAtMs).toBe(plan.dueMs + 5_000);
        expect(plan.problem).toBeUndefined();
    });

    it("RED-2: the mark's TTL is read right after the sign-out, while it is still past the refresh token's idle life", () => {
        const checkAt = markTtlCheckAtMs(venue.signedOutAtMs);
        expect(
            checkAt - venue.signedOutAtMs,
            "read within 10 s of the sign-out",
        ).toBeLessThanOrEqual(10_000);
        const ttlLeftS = ENDED_TTL_SECONDS - Math.ceil((checkAt - venue.signedOutAtMs) / 1000);
        expect(ttlLeftS).toBeGreaterThan(REFRESH_IDLE_TTL_SECONDS);
    });

    it("RED-3: a replay that cannot land before expires_at is refused with a problem, never scheduled", () => {
        const short = {
            ...venue,
            expiresAtMs: T0 + 8_000,
            accessToken: tokenWith(T0 / 1000, T0 / 1000 + 8),
        };
        expect(replayPlan(short).problem).toMatch(/before the access token expires/);
    });

    it("RED-4: a replay past the test budget is refused with a problem", () => {
        const late = { ...venue, budgetMs: 100_000 };
        expect(replayPlan(late).problem).toMatch(/budget/);
    });

    it("CONTROL-1: a 60 min token is due 5 min before its expiry (the skew's cap)", () => {
        const hour = {
            ...venue,
            expiresAtMs: T0 + 3_600_000,
            accessToken: tokenWith(T0 / 1000, T0 / 1000 + 3600),
        };
        expect(replayPlan(hour).dueMs).toBe(T0 + 3_600_000 - 300_000);
    });

    it("CONTROL-2: the arithmetic of the old schedule: a TTL read 121 s after the sign-out is at or below the 7-day floor", () => {
        expect(ENDED_TTL_SECONDS - 121).toBeLessThanOrEqual(REFRESH_IDLE_TTL_SECONDS);
    });
});
