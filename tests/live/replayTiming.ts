/**
 * CHAOS-15090: the timing of the forced-refresh replayed-cookie cell (auth-session-live.spec.ts), as pure functions so the
 * unit job can check it without a venue (tests/live/__tests__/replayTiming.test.ts).
 *
 * RED: this file encodes the cell's schedule at web 47914d9a (tests/live/auth-session-live.spec.ts:359-360 REPLAY_AFTER_MS =
 * 121_000, :480 the replay at sign-out + 121 s, :481 / :404-405 the mark's TTL read after that wait).
 */
import { refreshSkewMs } from "../../src/lib/refreshSkew";

/** What the cell knows: the copied cookie's expires_at and access token (the same fields auth.ts:600 reads). */
export interface ReplayInput {
    readonly signedInAtMs: number;
    readonly signedOutAtMs: number;
    readonly expiresAtMs: number;
    readonly accessToken: string;
    readonly budgetMs: number;
}

export interface ReplayPlan {
    /** When the server refreshes the copy: expires_at - refreshSkewMs(access token) (auth.ts:600). */
    readonly dueMs: number;
    /** When the cell replays the copy. */
    readonly replayAtMs: number;
    /** Why the plan cannot run (the cell FAILs with it), or undefined. */
    readonly problem?: string;
}

const REPLAY_AFTER_MS = 121_000;

export function replayPlan(input: ReplayInput): ReplayPlan {
    const dueMs = input.expiresAtMs - refreshSkewMs(input.accessToken);
    return { dueMs, replayAtMs: input.signedOutAtMs + REPLAY_AFTER_MS };
}

/** When the cell reads the mark's TTL, given the sign-out time. */
export function markTtlCheckAtMs(signedOutAtMs: number): number {
    return signedOutAtMs + REPLAY_AFTER_MS;
}
