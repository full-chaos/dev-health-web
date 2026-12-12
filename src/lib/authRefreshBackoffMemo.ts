import "server-only";
import { createHash } from "node:crypto";
import { processMemo } from "@/lib/processMemo";
import { refreshSkewMs } from "@/lib/refreshSkew";

export const REFRESH_BACKOFF_MEMO_MAX = 10_000;

/** The outcome a transient refresh answer wrote on the token: never a token, a bearer or key material. */
export type RefreshBackoff = {
    readonly until: number;
    readonly error: "refresh_rate_limited" | "refresh_unavailable";
    readonly failures: number;
};

// A read with no response sink (a server component's auth()) cannot write the back-off to the cookie,
// so it is also kept here, per process, keyed by the SHA-256 of the refresh token.
const backoffMemo = processMemo<RefreshBackoff>("authRefreshBackoffMemo");
let memoLimit = REFRESH_BACKOFF_MEMO_MAX;

/**
 * The back-off kept for this refresh token while its retry time (until - the refresh skew of a token with no access
 * token, as the cookie's own check) has not passed. An entry past its retry time can never be held again: it is
 * deleted.
 */
export function heldRefreshBackoff(refreshToken: string, now: number): RefreshBackoff | undefined {
    const key = refreshBackoffKey(refreshToken);
    const kept = backoffMemo.get(key);
    if (kept === undefined) return undefined;
    if (!held(kept, now)) {
        backoffMemo.delete(key);
        return undefined;
    }
    return kept;
}

export function keepRefreshBackoff(
    refreshTokens: readonly string[],
    backoff: RefreshBackoff,
    now: number,
): void {
    for (const refreshToken of refreshTokens) {
        const key = refreshBackoffKey(refreshToken);
        const kept = backoffMemo.get(key);
        // Parallel reads of one answer each draw their own jitter: a held entry keeps the earlier deadline, with the
        // failure count written beside it, so a hit never moves a cookie's deadline later.
        if (kept !== undefined && held(kept, now) && kept.until <= backoff.until) continue;
        backoffMemo.delete(key);
        makeRoom(now);
        backoffMemo.set(key, backoff);
    }
}

export function forgetRefreshBackoff(refreshToken: string): void {
    backoffMemo.delete(refreshBackoffKey(refreshToken));
}

export function resetRefreshBackoffMemoForTests(): void {
    backoffMemo.clear();
    memoLimit = REFRESH_BACKOFF_MEMO_MAX;
}

export function setRefreshBackoffMemoLimitForTests(limit: number): void {
    memoLimit = limit;
}

function makeRoom(now: number): void {
    if (backoffMemo.size < memoLimit) return;
    for (const [key, kept] of backoffMemo) {
        if (!held(kept, now)) backoffMemo.delete(key);
    }
    for (const key of backoffMemo.keys()) {
        if (backoffMemo.size < memoLimit) return;
        backoffMemo.delete(key);
    }
}

function held(kept: RefreshBackoff, now: number): boolean {
    return now <= kept.until - refreshSkewMs(undefined);
}

// Synchronous: the refresh call starts in the same turn as before, so parallel reads still share one refresh.
function refreshBackoffKey(refreshToken: string): string {
    return createHash("sha256").update(refreshToken).digest("hex");
}
