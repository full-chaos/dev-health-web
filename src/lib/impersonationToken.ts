import type { JWT } from "next-auth/jwt";

import { AdminApiError } from "@/lib/admin/api/_request";
import { impersonationApi } from "@/lib/admin/api/platform";
import type { RefreshResult } from "@/lib/authServiceWire";
import { logger } from "@/lib/logger";
import { refreshSkewMs } from "@/lib/refreshSkew";

const impersonationLogger = logger.child({ module: "impersonation" });

/** ACP-ADR-03 bounds a delegated session at 15 minutes; a longer `expires_in` is cut to it. */
export const MAX_DELEGATED_SECONDS = 15 * 60;

/**
 * The delegated token of an impersonation. The administrator's own token pair is never replaced:
 * stop and status are refused 403 for a delegated bearer, so they carry the administrator token.
 * The delegated token lives in the `imp_*` fields of the session JWT, set only from a sealed
 * handoff and dropped together.
 */

// The delegated service token (aud auth-service) is not kept: it would take about 1 KB of the
// session cookie (CHAOS-13105 byte budget) and no auth-service route is used while impersonating.
export type ImpersonationPair = {
    access_token: string;
    expires_in?: number;
    /** A start handoff only: the id of go-api's one-use record of the start (CHAOS-13184). */
    handoff_id?: string;
};

export function setImpersonationToken(token: JWT, pair: ImpersonationPair, now: number): void {
    token.imp_access_token = pair.access_token;
    token.imp_expires_at =
        now + Math.min(pair.expires_in ?? MAX_DELEGATED_SECONDS, MAX_DELEGATED_SECONDS) * 1000;
}

/** An end moves the floor to now: no start handoff sealed before it is admitted after it. */
export function clearImpersonationToken(token: JWT): void {
    if (isImpersonatingToken(token)) {
        token.imp_handoff_floor = Math.max(handoffFloor(token), Date.now());
    }
    token.imp_access_token = undefined;
    token.imp_expires_at = undefined;
}

function handoffFloor(token: JWT): number {
    const floor: unknown = token.imp_handoff_floor;
    return typeof floor === "number" && Number.isFinite(floor) ? floor : 0;
}

/**
 * The JWT floor, an extra refusal only (go-api's one-use record admits, confirmStartHandoff): a
 * start handoff passes it only when it was sealed after the last start that was used and after the
 * last end. A handoff with no readable seal time is refused.
 */
function aboveFloor(token: JWT, issuedMs: unknown): issuedMs is number {
    return (
        typeof issuedMs === "number" && Number.isFinite(issuedMs) && issuedMs > handoffFloor(token)
    );
}

function consumeStartHandoff(token: JWT, issuedMs: unknown): boolean {
    if (!aboveFloor(token, issuedMs)) return false;
    token.imp_handoff_floor = issuedMs;
    return true;
}

/** A session the backend refused names no user (its dead token stays). A transient error (5xx, network, 429) keeps it. */
export const TERMINAL_SESSION_ERRORS: ReadonlySet<unknown> = new Set([
    "user_invalid",
    "refresh_failed",
]);

/** The session error of an update whose start handoff go-api did not confirm; it answers 503. */
export const HANDOFF_UNCONFIRMED_ERROR = "impersonation_handoff_unconfirmed";

/** The unconfirmed error lives for the one update that set it. */
export function clearHandoffUnconfirmed(token: JWT): void {
    if (token.error === HANDOFF_UNCONFIRMED_ERROR) token.error = undefined;
}

/**
 * A start handoff is admitted only when go-api uses up its one-use record (CHAOS-13184): the record
 * outlives the JWT, so a new JWT (a re-login, another tab) cannot admit the handoff again. A 409 is
 * a refusal. Any other answer, a failed call or no administrator bearer is no confirm: the handoff
 * is refused, the update answers 503, and the JWT floor never admits in its place. A handoff below
 * the floor asks go-api nothing: admitPairWrite refuses it.
 */
export async function confirmStartHandoff<
    H extends { kind: string; issued_ms?: unknown; pair: unknown },
>(token: JWT, handoff: H | null): Promise<H | null> {
    if (handoff?.kind !== "impersonation" || !aboveFloor(token, handoff.issued_ms)) return handoff;
    const handoffId = (handoff.pair as { handoff_id?: unknown }).handoff_id;
    const bearer = token.access_token;
    let refused = false;
    if (typeof handoffId === "string" && typeof bearer === "string" && bearer) {
        try {
            const answer = await impersonationApi.consumeHandoff(handoffId, bearer);
            if (answer?.status === "consumed") return handoff;
        } catch (error) {
            refused = error instanceof AdminApiError && error.status === 409;
        }
    }
    if (refused) {
        impersonationLogger.warn(
            {
                event: "impersonation_start_handoff_refused",
                reason: "record_used_or_gone",
                user_id: token.id,
            },
            "impersonation start handoff refused: its one-use record is used, gone or another administrator's",
        );
    } else {
        impersonationLogger.error(
            { event: "impersonation_start_handoff_unconfirmed", user_id: token.id },
            "impersonation start handoff refused: go-api did not confirm its one-use record",
        );
        // The unconfirmed error lives one update: over a terminal error it would revive the session.
        if (!TERMINAL_SESSION_ERRORS.has(token.error)) token.error = HANDOFF_UNCONFIRMED_ERROR;
    }
    return null;
}

/**
 * The one source of the impersonation state (D6720): a session impersonates exactly when it holds
 * delegated token fields. No flag is stored; the status read can end an impersonation, never start
 * one. Fields that are present but unreadable still count (fail closed): no bearer is served then.
 */
export function isImpersonatingToken(token: JWT): boolean {
    return token.imp_access_token != null || token.imp_expires_at != null;
}

/** The delegated bearer while a readable one is held. */
export function delegatedToken(token: JWT): string | undefined {
    const value: unknown = token.imp_access_token;
    return typeof value === "string" && value !== "" ? value : undefined;
}

/** A sealed end handoff ends the impersonation only when it names the delegated token held. */
export function endImpersonationByHandoff(token: JWT, ended: string): boolean {
    if (!isImpersonatingToken(token) || token.imp_access_token !== ended) return false;
    dropImpersonation(token);
    return true;
}

/**
 * The one guard of the token pair while an impersonation is live (a delegated token is held). Only the administrator's own refresh rotates the pair. A handoff of another kind is
 * refused: an org switch or a password change made under the delegated bearer answers with the
 * target's pair. A sign-in starts a new session, so the delegated state is dropped first.
 */
export function admitPairWrite<H extends { kind: string; issued_ms?: unknown }>(
    token: JWT,
    handoff: H | null,
    signIn: boolean,
): H | null {
    if (handoff?.kind === "impersonation" && !consumeStartHandoff(token, handoff.issued_ms)) {
        impersonationLogger.warn(
            { event: "impersonation_start_handoff_refused", user_id: token.id },
            "impersonation start handoff refused: already used or sealed before the last end",
        );
        return null;
    }
    if (!isImpersonatingToken(token)) return handoff?.kind === "impersonationEnd" ? null : handoff;
    if (signIn) {
        dropImpersonation(token);
        return handoff;
    }
    return handoff?.kind === "impersonation" || handoff?.kind === "impersonationEnd"
        ? handoff
        : null;
}

/** The callback's back-off rule: a stored retry stamp (now + 5 min + jitter) is due this long before it. */
export const ADMIN_REFRESH_LEAD_MS = 5 * 60 * 1000;

/**
 * True when delegated fields are held and the token has run out. A missing or unreadable expiry, or
 * an unreadable token, counts as run out: the stop then runs and no bearer is served meanwhile.
 */
export function delegatedExpired(token: JWT, now: number): boolean {
    if (!isImpersonatingToken(token)) return false;
    const expiresAt: unknown = token.imp_expires_at;
    if (delegatedToken(token) === undefined || typeof expiresAt !== "number") return true;
    return !Number.isFinite(expiresAt) || now >= expiresAt;
}

/** The administrator's own access token is present and not expired. */
export function adminBearerLive(token: JWT, now: number): boolean {
    if (typeof token.access_token !== "string" || !token.access_token) return false;
    const expiresAt = adminBearerExpiry(token);
    return expiresAt === undefined || now < expiresAt;
}

/** The expiry of the administrator's own access token: the earlier of its signed exp and the stored expiry. */
function adminBearerExpiry(token: JWT): number | undefined {
    const stored = token.expires_at as number | undefined;
    const signed =
        typeof token.access_token === "string" && token.access_token
            ? signedExpMs(token.access_token)
            : undefined;
    return signed === undefined ? stored : stored === undefined ? signed : Math.min(stored, signed);
}

// Read without a check (the token comes from the server-sealed cookie): it can only shorten the liveness.
function signedExpMs(accessToken: string): number | undefined {
    const payload = accessToken.split(".")[1];
    if (!payload) return undefined;
    try {
        const exp = (
            JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
                exp?: unknown;
            } | null
        )?.exp;
        return typeof exp === "number" && Number.isFinite(exp) ? exp * 1000 : undefined;
    } catch {
        return undefined;
    }
}

async function stopWith(adminBearer: string): Promise<boolean> {
    try {
        await impersonationApi.stop(adminBearer);
        return true;
    } catch {
        return false;
    }
}

// The `sid` claim of the delegated token is the wire form ("ses_" + base64url of the 16 bytes) of
// the delegated session id, the id of auth-service's session row and audit row. Read without a
// check, for the log line only: no decision is made on it.
function delegationIdsOf(accessToken: unknown): { sid?: string; delegation_id?: string } {
    if (typeof accessToken !== "string") return {};
    const payload = accessToken.split(".")[1];
    if (!payload) return {};
    let sid: unknown;
    try {
        const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as unknown;
        sid = (claims as { sid?: unknown } | null)?.sid;
    } catch {
        return {};
    }
    if (typeof sid !== "string") return {};
    const bytes = sid.startsWith("ses_") ? Buffer.from(sid.slice(4), "base64url") : undefined;
    if (!bytes || bytes.length !== 16) return { sid };
    const hex = bytes.toString("hex");
    return {
        sid,
        delegation_id: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
    };
}

function dropImpersonation(token: JWT): void {
    clearImpersonationToken(token);
    token.impersonated_user_id = undefined;
    token.impersonated_email = undefined;
    token.impersonated_org_id = undefined;
}

/**
 * The session ends while a delegated token is held. A live administrator bearer stops the row
 * first; without one, or when the stop fails, one error event says the stop was not recorded (the
 * server row then ends at its own expiry). The delegated state is dropped either way.
 */
export async function endImpersonationForSignOut(token: JWT, now: number): Promise<void> {
    if (!isImpersonatingToken(token)) return;
    const stopped = adminBearerLive(token, now) && (await stopWith(token.access_token as string));
    if (!stopped) {
        impersonationLogger.error(
            {
                event: "impersonation_stop_not_recorded",
                ...delegationIdsOf(token.imp_access_token),
                user_id: token.id,
                target_user_id: token.impersonated_user_id,
                org_id: token.impersonated_org_id,
            },
            "impersonation stop not recorded",
        );
    }
    dropImpersonation(token);
}

/**
 * The backend refused the administrator session: its bearer is gone, so no stop can run. The delegated
 * state is dropped with it; one error event says the stop was not recorded (no token or session id).
 */
export function endImpersonationForRefusedSession(token: JWT): void {
    if (!isImpersonatingToken(token)) return;
    impersonationLogger.error(
        {
            event: "impersonation_stop_not_recorded",
            reason: "session_refused",
            user_id: token.id,
            target_user_id: token.impersonated_user_id,
            org_id: token.impersonated_org_id,
        },
        "impersonation stop not recorded",
    );
    dropImpersonation(token);
}

/**
 * A delegation held with no live administrator credential (no live access token and no refresh token: only the
 * terminal arms drop both, a refresh back-off keeps the refresh token, an access-only pair can expire) ends at once
 * and keeps a terminal error. True when it ended.
 */
export function endDelegationWithoutAdmin(token: JWT, now: number): boolean {
    if (!isImpersonatingToken(token) || token.refresh_token || adminBearerLive(token, now))
        return false;
    impersonationLogger.error(
        {
            event: "impersonation_stop_not_recorded",
            reason: "no_administrator_credential",
            user_id: token.id,
            target_user_id: token.impersonated_user_id,
            org_id: token.impersonated_org_id,
        },
        "impersonation stop not recorded",
    );
    dropImpersonation(token);
    if (!TERMINAL_SESSION_ERRORS.has(token.error)) token.error = "user_invalid";
    return true;
}

/**
 * THE serve gate (CHAOS-14946): a delegated bearer is served only while the administrator's own bearer is live and the
 * session carries no error (a refusal of validation or of the status read leaves user_invalid).
 */
export function delegatedBearerServable(token: JWT, now: number): boolean {
    return !token.error && adminBearerLive(token, now);
}

/**
 * The jwt drop of a delegation the serve gate refuses, by reason, so the cookie loses it: a terminal error ends it as a
 * refused session, no live administrator credential as endDelegationWithoutAdmin. A transient error keeps it (the
 * gate serves no bearer meanwhile). True when it ended.
 */
export function endDelegationNotServable(token: JWT, now: number): boolean {
    if (!isImpersonatingToken(token) || delegatedBearerServable(token, now)) return false;
    if (TERMINAL_SESSION_ERRORS.has(token.error)) {
        endImpersonationForRefusedSession(token);
        return true;
    }
    return endDelegationWithoutAdmin(token, now);
}

/**
 * The status read with the administrator bearer was refused by policy (403), not as a refused principal (401): the
 * delegation ends (the floor moves) and the administrator session stays. One event; no token or session id.
 */
export function endImpersonationForStatusForbidden(token: JWT): void {
    if (!isImpersonatingToken(token)) return;
    impersonationLogger.error(
        {
            event: "impersonation_stop_not_recorded",
            reason: "status_forbidden",
            user_id: token.id,
            target_user_id: token.impersonated_user_id,
            org_id: token.impersonated_org_id,
        },
        "impersonation stop not recorded",
    );
    dropImpersonation(token);
}

type Rotated = Extract<RefreshResult, { kind: "rotated" }>;

export type ImpersonationStep =
    /** No delegated token, or a live one: nothing to do. */
    | { kind: "none" }
    /** The stop answered 2xx and the delegated fields are gone. */
    | { kind: "stopped"; refreshed?: RefreshResult }
    /** The stop failed: the fields stay (no bearer is served) and the next request retries. */
    | { kind: "kept"; refreshed?: RefreshResult }
    /** No live administrator bearer: the session is ended (tokens dropped). */
    | { kind: "ended" };

/**
 * The first step of the JWT callback: an expired delegated token is stopped with a live
 * administrator bearer, never the delegated one. When the administrator token is missing, expired
 * or near its end, its pair is refreshed here first; a rotated pair is written at once, any other
 * outcome is handed back (`refreshed`) for the callback's own refresh branches, which then do not
 * call again. With no live bearer the session ends, unless the refresh answer was transient (429, 5xx, a call
 * failure, CHAOS-14962): then the delegation and the refresh token are kept, no bearer is served, and the callback's
 * own transient arm sets the error and the back-off, so the read after it retries. Never throws.
 */
export async function resolveImpersonationStep(
    token: JWT,
    now: number,
    admin: { refresh: () => Promise<RefreshResult>; applyRotated: (r: Rotated) => void },
): Promise<ImpersonationStep> {
    if (!delegatedExpired(token, now)) return { kind: "none" };
    let live = adminBearerLive(token, now);
    const expiresAt = token.expires_at as number | undefined;
    // Inside a refresh back-off (a transient or rate-limited refresh dropped the administrator bearer
    // and set the next try): no refresh now and no bearer served; the first read after the back-off
    // refreshes and stops, or ends the session, as below (CHAOS-14039).
    const inBackoff =
        !live &&
        (token.error === "refresh_unavailable" || token.error === "refresh_rate_limited") &&
        expiresAt !== undefined &&
        now <= expiresAt - ADMIN_REFRESH_LEAD_MS;
    if (inBackoff) return { kind: "kept" };
    const bearerExpiry = adminBearerExpiry(token);
    // The lead of a live bearer is the refresh skew of its own token (min(5 min, half its lifetime)): a just-rotated
    // short token is not due at once, so a failed stop cannot chain rotations into a refresh-credential reuse.
    const near =
        live &&
        bearerExpiry !== undefined &&
        now > bearerExpiry - refreshSkewMs(token.access_token);
    let refreshed: RefreshResult | undefined;
    if ((!live || near) && token.refresh_token) {
        const answer = await admin
            .refresh()
            .catch((): RefreshResult => ({ kind: "transient", errorName: "step_refresh_threw" }));
        if (answer.kind === "rotated") {
            admin.applyRotated(answer);
            live = adminBearerLive(token, now);
        } else {
            refreshed = answer;
        }
    }
    if (!live) {
        // CHAOS-14962: never drop the refresh token on a transient refresh answer (the CHAOS-14946 rule).
        if (refreshed && refreshed.kind !== "terminal") return { kind: "kept", refreshed };
        await endImpersonationForSignOut(token, now);
        token.access_token = undefined;
        token.refresh_token = undefined;
        token.session_access_token = undefined;
        token.session_expires_at = undefined;
        token.act_sub = undefined;
        token.error = "refresh_failed";
        return { kind: "ended" };
    }
    if (await stopWith(token.access_token as string)) {
        clearImpersonationToken(token);
        return { kind: "stopped", refreshed };
    }
    return { kind: "kept", refreshed };
}
