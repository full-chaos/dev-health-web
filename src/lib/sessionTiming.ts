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
