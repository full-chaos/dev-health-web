/**
 * Session timing shared by the server session code and the live specs (no server-only import: a live spec reads it).
 * VALIDATION_INTERVAL_MS and VALIDATION_BACKOFF_CAP_MS drive the periodic backend validation (authValidationMemo.ts).
 * ENDED_TTL_SECONDS is the life of the sign-out mark (sessionEnded.ts). CHAOS-14948: the mark outlives the longest
 * validation wait, so a copy of a signed-out cookie is refused by the mark until its next due check: the backoff cap
 * (its jitter never passes the cap) plus one validation interval (a memo hit, Valkey's whole-second EX, clock skew).
 */
export const VALIDATION_INTERVAL_MS = 60 * 1000;
export const VALIDATION_BACKOFF_CAP_MS = 15 * 60 * 1000;
export const ENDED_TTL_SECONDS = Math.ceil(
    (VALIDATION_BACKOFF_CAP_MS + VALIDATION_INTERVAL_MS) / 1000,
);
