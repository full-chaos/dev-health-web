/**
 * Session timing shared by the server session code and the live specs (no server-only import: a live spec reads it).
 * VALIDATION_INTERVAL_MS and VALIDATION_BACKOFF_CAP_MS drive the periodic backend validation (authValidationMemo.ts).
 * ENDED_TTL_SECONDS is the life of the sign-out mark (sessionEnded.ts). CHAOS-14948: the mark outlives everything that
 * can still serve a copy of a signed-out cookie:
 * - the longest validation wait: the backoff cap (its jitter never passes the cap) plus one validation interval (a memo
 *   hit, Valkey's whole-second EX, clock skew);
 * - the copy's refresh token: after its access token dies, a transient refresh answer (5xx, 429, a call failure) keeps
 *   the refresh token and names the user (auth.ts refresh step), so the mark lasts the refresh token's idle life plus
 *   60 s. After a sign-out the session cannot roll, so that life bounds every refresh-eligible copy.
 * refusedTtlSeconds is the life of the refusal mark (sessionRefused.ts, CHAOS-14956), never longer than ENDED_TTL_SECONDS.
 */
export const VALIDATION_INTERVAL_MS = 60 * 1000;
export const VALIDATION_BACKOFF_CAP_MS = 15 * 60 * 1000;
/**
 * auth-service's refresh token idle life, 7 days rolling. Ops at the prod pin d27b038f9293:
 * internal/auth/sessionrule/sessionrule.go:22 DefaultRefreshTTL = 7 * 24 * time.Hour, named by
 * internal/auth/session/store.go:55 and returned by internal/auth/authruntime/authorize.go:29-31 (no env override).
 */
export const REFRESH_IDLE_TTL_SECONDS = 7 * 24 * 60 * 60;
export const ENDED_TTL_SECONDS = Math.max(
    Math.ceil((VALIDATION_BACKOFF_CAP_MS + VALIDATION_INTERVAL_MS) / 1000),
    REFRESH_IDLE_TTL_SECONDS + 60,
);
/**
 * CHAOS-14956: the life of the refusal mark (sessionRefused.ts) after the refused access token's signed exp: the validation
 * backoff cap (15 min). A copy of the pre-refusal cookie serves its access token at most to that exp (the serve gate reads
 * it); the tail covers a validation that waits in backoff and clock skew at the exp.
 */
export const REFUSED_TAIL_SECONDS = Math.ceil(VALIDATION_BACKOFF_CAP_MS / 1000);

/**
 * The EX seconds of a refusal mark (reader ruling F2): min(ENDED_TTL_SECONDS, the access token's remaining signed life +
 * REFUSED_TAIL_SECONDS). No exp, or an exp already past: the tail only. Never less than 1 s.
 */
export function refusedTtlSeconds(accessExpSeconds: number | undefined, nowMs: number): number {
    const remaining =
        accessExpSeconds === undefined
            ? 0
            : Math.max(0, Math.ceil(accessExpSeconds - nowMs / 1000));
    return Math.max(1, Math.min(ENDED_TTL_SECONDS, remaining + REFUSED_TAIL_SECONDS));
}
