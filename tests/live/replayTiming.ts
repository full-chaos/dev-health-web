/**
 * CHAOS-15090: the timing of the forced-refresh replayed-cookie cell (auth-session-live.spec.ts), as pure functions so the
 * unit job checks it without a venue (tests/live/__tests__/replayTiming.test.ts). The spec has no timing literal of its
 * own: every wait of the cell comes from here.
 */
import { refreshSkewMs } from "../../src/lib/refreshSkew";

/** The cell's Playwright timeout. */
export const REPLAY_CELL_TIMEOUT_MS = 300_000;
/** The replay comes this long after refresh is due, so the server refreshes the copy instead of validating it. */
export const REPLAY_AFTER_DUE_MS = 5_000;
/** Kept free after the replay for the three reads. */
export const READS_RESERVE_MS = 30_000;

/** What the cell knows: the copied cookie's expires_at and access token (the same fields auth.ts:600 reads). */
export interface ReplayInput {
    readonly signedInAtMs: number;
    readonly signedOutAtMs: number;
    readonly expiresAtMs: number;
    readonly accessToken: string;
    /** The cell's time left at signedInAtMs. */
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

export function replayPlan(input: ReplayInput): ReplayPlan {
    const dueMs = input.expiresAtMs - refreshSkewMs(input.accessToken);
    const replayAtMs = dueMs + REPLAY_AFTER_DUE_MS;
    let problem: string | undefined;
    if (!Number.isFinite(dueMs)) {
        problem = "the copy has no usable expires_at";
    } else if (replayAtMs >= input.expiresAtMs) {
        problem = "the replay at refresh due + 5 s does not land before the access token expires";
    } else if (replayAtMs + READS_RESERVE_MS > input.signedInAtMs + input.budgetMs) {
        problem = "the replay and its reads do not fit in the cell's time budget";
    } else if (replayAtMs <= input.signedOutAtMs) {
        problem = "refresh was due before the sign-out returned";
    }
    return { dueMs, replayAtMs, problem };
}

/** When the cell reads the mark's TTL: right after the sign-out returns, while the TTL is still past 7 days. */
export function markTtlCheckAtMs(signedOutAtMs: number): number {
    return signedOutAtMs;
}
