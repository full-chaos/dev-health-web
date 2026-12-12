import "server-only";
import type { JWT } from "next-auth/jwt";
import { logSessionBranch, thrownErrorName } from "@/lib/authSessionLog";
import { getBackendUrl } from "@/lib/origin";
import { processMemo } from "@/lib/processMemo";
import { withDeadline } from "@/lib/serverDeadline";
import { deadlineFetch } from "@/lib/serverDeadline";
import { accessExpSecondsOf, markSessionRefused } from "@/lib/sessionRefused";
import { VALIDATION_BACKOFF_CAP_MS, VALIDATION_INTERVAL_MS } from "@/lib/sessionTiming";

// The interval and the cap live in sessionTiming.ts: the sign-out mark's life is derived from them (CHAOS-14948).
export { VALIDATION_BACKOFF_CAP_MS, VALIDATION_INTERVAL_MS };
const VALIDATION_BACKOFF_BASE_MS = 60 * 1000;
const VALIDATION_BACKOFF_FLOOR_MS = 5 * 1000;
// A refused access token with no signed exp keeps its memo entry this long (CHAOS-14956).
const INVALID_MEMO_FALLBACK_MS = 60 * 60 * 1000;

type ValidationOutcome =
    | { readonly kind: "valid"; readonly checkedAt: number }
    | { readonly kind: "transient"; readonly retryAfter: number; readonly failures: number }
    | { readonly kind: "invalid" };

type ValidationMemoEntry =
    | { readonly kind: "inFlight"; readonly promise: Promise<ValidationOutcome> }
    | { readonly kind: "valid"; readonly validUntil: number; readonly checkedAt: number }
    | { readonly kind: "transient"; readonly retryAfter: number; readonly failures: number }
    | { readonly kind: "invalid"; readonly until: number };

// One Map per process, not per bundle: the proxy, the page render and the route handlers share it.
const validationMemo = processMemo<ValidationMemoEntry>("authValidationMemo");
export const VALIDATION_MEMO_MAX = 10_000;
let memoLimit = VALIDATION_MEMO_MAX;

export async function applyBackendValidationMemo(token: JWT, now: number): Promise<void> {
    const accessToken = token.access_token;
    if (!accessToken) return;

    const memoKey = await validationMemoKey(accessToken);
    const memoized = validationMemo.get(memoKey);
    if (memoized !== undefined && isDead(memoized, now)) validationMemo.delete(memoKey);

    // A hit carries the memo's own check time: the next backend check is due 60 s after the last
    // real one, so a forced sign-out ends this session within VALIDATION_INTERVAL_MS.
    if (memoized?.kind === "valid" && memoized.validUntil > now) {
        applyValidationOutcome(token, { kind: "valid", checkedAt: memoized.checkedAt });
        return;
    }

    if (memoized?.kind === "transient" && memoized.retryAfter > now) {
        applyValidationOutcome(token, {
            kind: "transient",
            retryAfter: memoized.retryAfter,
            failures: memoized.failures,
        });
        return;
    }

    // CHAOS-14956: a refused access token stays refused in this process until its signed exp (an in-process backstop of
    // the Valkey refusal mark: a copy of the pre-refusal cookie is not validated again here).
    if (memoized?.kind === "invalid" && memoized.until > now) {
        applyValidationOutcome(token, { kind: "invalid" });
        return;
    }

    if (memoized?.kind === "inFlight") {
        applyValidationOutcome(token, await memoized.promise);
        return;
    }

    const memoFailures = memoized?.kind === "transient" ? memoized.failures : 0;
    const failures = Math.max(validationFailureCount(token), memoFailures) + 1;
    // The memo stores the RACED promise (CHAOS-9114): whatever the validate call waits on, the
    // entry settles at the outer deadline into the existing transient outcome (session kept).
    const promise = withDeadline(validateBackendSession(accessToken, failures, now), {
        kind: "auth",
        op: "auth validate (memo)",
    }).catch(() => transientOutcome(failures, now));
    setMemo(memoKey, { kind: "inFlight", promise }, now);

    const outcome = await promise;
    if (outcome.kind === "valid") {
        setMemo(
            memoKey,
            {
                kind: "valid",
                checkedAt: outcome.checkedAt,
                validUntil: outcome.checkedAt + VALIDATION_INTERVAL_MS,
            },
            now,
        );
    } else if (outcome.kind === "transient") {
        setMemo(
            memoKey,
            { kind: "transient", retryAfter: outcome.retryAfter, failures: outcome.failures },
            now,
        );
    } else {
        const exp = accessExpSecondsOf(accessToken);
        setMemo(
            memoKey,
            {
                kind: "invalid",
                until: exp === undefined ? now + INVALID_MEMO_FALLBACK_MS : exp * 1000,
            },
            now,
        );
        // CHAOS-14956: only the read that made the call records the refusal (the waiters share its answer), before it
        // answers: a read of a copy of the pre-refusal cookie, on any pod, is refused (auth.ts read guards).
        await markSessionRefused(accessToken);
    }

    applyValidationOutcome(token, outcome);
}

export function resetValidationMemoForTests(): void {
    validationMemo.clear();
    memoLimit = VALIDATION_MEMO_MAX;
}

export function setValidationMemoLimitForTests(limit: number): void {
    memoLimit = limit;
}

// Each comparison is the live check of applyBackendValidationMemo: dead means the read treats it as a miss.
function isDead(entry: ValidationMemoEntry, now: number): boolean {
    if (entry.kind === "valid") return entry.validUntil <= now;
    if (entry.kind === "transient") return entry.retryAfter <= now;
    if (entry.kind === "invalid") return entry.until <= now;
    return false;
}

function setMemo(key: string, entry: ValidationMemoEntry, now: number): void {
    if (!validationMemo.has(key)) makeRoom(now);
    validationMemo.set(key, entry);
}

// Order: dead entries but transient ones, then the oldest valid or invalid, then the oldest transient (it alone holds the
// back-off count). An in-flight entry has waiters on its promise and is never evicted: a memo full of them writes anyway.
function makeRoom(now: number): void {
    if (validationMemo.size < memoLimit) return;
    for (const [key, entry] of validationMemo) {
        if (entry.kind !== "transient" && isDead(entry, now)) validationMemo.delete(key);
    }
    for (const [key, entry] of validationMemo) {
        if (validationMemo.size < memoLimit) return;
        if (entry.kind === "valid" || entry.kind === "invalid") validationMemo.delete(key);
    }
    for (const [key, entry] of validationMemo) {
        if (validationMemo.size < memoLimit) return;
        if (entry.kind === "transient") validationMemo.delete(key);
    }
}

async function validateBackendSession(
    accessToken: string,
    failures: number,
    now: number,
): Promise<ValidationOutcome> {
    try {
        const backendUrl = getBackendUrl();
        const res = await deadlineFetch("auth")(`${backendUrl}/api/v1/auth/validate`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: accessToken }),
        });

        // The session ends only on an answer that refuses it (CHAOS-8444):
        //  - a 2xx body with `valid: false`, the one way the validate endpoint
        //    says "this user is no longer valid";
        //  - 401 or 403. The endpoint does not send them today, but a refusal
        //    of the credentials must never keep a session.
        // Every other answer says nothing about the user: a 404 from a router
        // that has no backend during a roll, a 400 or 422, a 429, a 5xx, a 2xx
        // body without a boolean `valid` (a body that is not JSON included).
        // Those keep the session, are logged with their status, and validation
        // is retried after backoff. The access token still expires on its own
        // clock, and then the refresh path decides.
        if (res.ok) {
            const verdict = validVerdict(await readJson(res));
            if (verdict === true) return { kind: "valid", checkedAt: now };
            if (verdict === false) {
                logSessionBranch({
                    operation: "validate",
                    branch: "user_invalid",
                    status: res.status,
                });
                return { kind: "invalid" };
            }
        } else if (res.status === 401 || res.status === 403) {
            logSessionBranch({ operation: "validate", branch: "user_invalid", status: res.status });
            return { kind: "invalid" };
        }

        logSessionBranch({
            operation: "validate",
            branch: "validate_transient",
            status: res.status,
            failures,
        });
        return transientOutcome(failures, now);
    } catch (error) {
        logSessionBranch({
            operation: "validate",
            branch: "validate_call_failed",
            errorName: thrownErrorName(error),
            failures,
        });
        return transientOutcome(failures, now);
    }
}

/**
 * The JSON body of an answer, or undefined when it cannot be read. An answer
 * that arrived but is not JSON is not a failed call: the caller logs it with
 * its status, not as a network failure.
 */
async function readJson(res: Response): Promise<unknown> {
    try {
        return await res.json();
    } catch {
        return undefined;
    }
}

/** The boolean `valid` of a validate answer, or undefined when the body does not carry one. */
function validVerdict(body: unknown): boolean | undefined {
    if (typeof body !== "object" || body === null) return undefined;
    const valid = (body as { valid?: unknown }).valid;
    return typeof valid === "boolean" ? valid : undefined;
}

function transientOutcome(failures: number, now: number): ValidationOutcome {
    const cappedDelay = Math.min(
        VALIDATION_BACKOFF_CAP_MS,
        VALIDATION_BACKOFF_BASE_MS * Math.pow(2, failures - 1),
    );
    const jitteredDelay =
        VALIDATION_BACKOFF_FLOOR_MS + Math.random() * (cappedDelay - VALIDATION_BACKOFF_FLOOR_MS);
    return { kind: "transient", retryAfter: now + jitteredDelay, failures };
}

function validationFailureCount(token: JWT): number {
    return typeof token.validation_failures === "number" ? token.validation_failures : 0;
}

function applyValidationOutcome(token: JWT, outcome: ValidationOutcome): void {
    if (outcome.kind === "valid") {
        token.last_validated = outcome.checkedAt;
        token.validation_failures = 0;
        return;
    }

    if (outcome.kind === "transient") {
        token.validation_failures = outcome.failures;
        token.last_validated = outcome.retryAfter - VALIDATION_INTERVAL_MS;
        return;
    }

    refuseSession(token);
}

/** The backend refused the session's credentials: both tokens go and the session names no user. */
export function refuseSession(token: JWT): void {
    token.access_token = undefined;
    token.refresh_token = undefined;
    token.session_access_token = undefined;
    token.session_expires_at = undefined;
    token.act_sub = undefined;
    token.error = "user_invalid";
}

async function validationMemoKey(accessToken: string): Promise<string> {
    const digest = await globalThis.crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(accessToken),
    );
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0"))
        .join("")
        .slice(0, 32);
}
