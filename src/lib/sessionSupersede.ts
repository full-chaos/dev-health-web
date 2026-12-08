import "server-only";
import { createHash, randomBytes } from "node:crypto";

import { logger } from "@/lib/logger";
import { getRedis } from "@/lib/redis";

/**
 * CHAOS-14884: a short record "this auth-service session was replaced a moment ago". The routes that
 * replace the caller's session (switch-org, change-password, onboard) write it before they answer the
 * browser; a session read that carries a marked session id writes no cookie (auth.ts jwt callback), so a
 * read in flight with the old cookie cannot clear or roll back the new one. Fail-open: without Valkey
 * nothing is marked or held (the behaviour before), with one warning per failed call.
 */

export const SUPERSEDE_TTL_SECONDS = 120;
export const SUPERSEDE_CALL_DEADLINE_MS = 250;
const KEY_PREFIX = "web:session-superseded:";
const GENERATION_KEY_PREFIX = "web:session-gen:";

/**
 * The auth-service session id a token pair belongs to: the `sid` claim of its access token only. A handoff
 * pair without a sid field (onboard, a legacy activeOrg pair) leaves the old sid in the cookie while the
 * access token is already the new session's, so the kept sid is never used. No access token (dropped
 * after a failed refresh) or no claim = no id: nothing is marked or held.
 */
export function sessionIdOf(tokens: { access_token?: unknown }): string | undefined {
    return sidClaim(tokens.access_token);
}

function sidClaim(accessToken: unknown): string | undefined {
    if (typeof accessToken !== "string") return undefined;
    const payload = accessToken.split(".")[1];
    if (!payload) return undefined;
    try {
        const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as unknown;
        const sid = (claims as { sid?: unknown } | null)?.sid;
        return typeof sid === "string" && sid ? sid : undefined;
    } catch {
        return undefined;
    }
}

/** The Valkey key of a session id: a hash, never the id itself. */
export function supersedeKey(sid: string): string {
    return KEY_PREFIX + createHash("sha256").update(sid).digest("hex");
}

type Operation = "mark" | "check" | "generation_set" | "generation_check" | "handoff_check";

function unavailable(
    operation: Operation,
    reason: "no_sid" | "no_client" | "timeout" | "error",
): undefined {
    logger.warn(
        { module: "session-supersede", operation, reason },
        "session supersede record unavailable",
    );
    return undefined;
}

async function bounded<T>(operation: Operation, call: () => Promise<T>): Promise<T | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), SUPERSEDE_CALL_DEADLINE_MS);
    });
    try {
        const result = await Promise.race([call(), timeout]);
        return result === "timeout" ? unavailable(operation, "timeout") : result;
    } catch {
        return unavailable(operation, "error");
    } finally {
        clearTimeout(timer);
    }
}

/** Marks a replaced session for SUPERSEDE_TTL_SECONDS. Never throws; a failure leaves it unmarked. */
export async function markSessionSuperseded(sid: string | undefined): Promise<void> {
    if (!sid) return unavailable("mark", "no_sid");
    const redis = await getRedis();
    if (!redis) return unavailable("mark", "no_client");
    await bounded("mark", () => redis.set(supersedeKey(sid), "1", "EX", SUPERSEDE_TTL_SECONDS));
}

/** The sid mark: true or false, or undefined when unknown (no id, no Valkey, error, slow: one warning). */
async function supersededState(sid: string | undefined): Promise<boolean | undefined> {
    if (!sid) return unavailable("check", "no_sid");
    const redis = await getRedis();
    if (!redis) return unavailable("check", "no_client");
    const hit = await bounded("check", () => redis.exists(supersedeKey(sid)));
    return hit === undefined ? undefined : hit === 1;
}

/** Whether the session was marked within SUPERSEDE_TTL_SECONDS. Unknown (no id, no Valkey, error, slow) is false. */
export async function isSessionSuperseded(sid: string | undefined): Promise<boolean> {
    return (await supersededState(sid)) === true;
}

/**
 * CHAOS-15079: the session generation. A session cookie carries `lineage` (minted when a session starts in
 * this browser, kept through refreshes, a dropped access token and every handoff) and `gen` (set by the
 * last handoff). A handoff stores its new gen as the lineage's current one for SUPERSEDE_TTL_SECONDS
 * before the browser gets it; a read whose gen is not the current one is a replaced session's read and
 * writes no cookie. Unlike the access token's sid, it survives the access token's removal. Values are
 * random and never logged.
 */
export function newSessionStamp(): string {
    return randomBytes(16).toString("base64url");
}

/** The Valkey key of a lineage's current generation: a hash, never the lineage itself. */
export function generationKey(lineage: string): string {
    return GENERATION_KEY_PREFIX + createHash("sha256").update(lineage).digest("hex");
}

/** A handoff's generation: the lineage it continues (a new one for a session that has none) and its gen. */
export type HandoffGeneration = { lineage: string; gen?: string };

/**
 * Starts a new generation for a handoff of `lineage` (a session without one gets a new lineage) and stores it
 * as the lineage's current one, before the browser gets the handoff. Never throws: when the store fails it
 * returns no gen (one warning), so the handoff carries none and nothing is held, as without Valkey.
 */
export async function advanceGeneration(lineage: unknown): Promise<HandoffGeneration> {
    const kept = typeof lineage === "string" && lineage ? lineage : newSessionStamp();
    const gen = newSessionStamp();
    const redis = await getRedis();
    if (!redis) {
        unavailable("generation_set", "no_client");
        return { lineage: kept };
    }
    const stored = await bounded("generation_set", () =>
        redis.set(generationKey(kept), gen, "EX", SUPERSEDE_TTL_SECONDS),
    );
    return stored === undefined ? { lineage: kept } : { lineage: kept, gen };
}

/** The lineage's live generation record: the gen, null when none, undefined when unknown (one warning). */
async function liveGeneration(
    operation: Operation,
    lineage: string,
): Promise<string | null | undefined> {
    const redis = await getRedis();
    if (!redis) return unavailable(operation, "no_client");
    const current = await bounded(operation, () => redis.get(generationKey(lineage)));
    if (current === undefined) return undefined;
    return typeof current === "string" && current ? current : null;
}

/**
 * Whether a cookie of `lineage` / `gen` belongs to a replaced generation: the lineage has a current gen
 * (set by a handoff less than SUPERSEDE_TTL_SECONDS ago) and it is another one. When the record does not
 * decide (none, or the cookie's own gen), and for a cookie with no gen (its handoff's generation store failed
 * or timed out, so a live record may be its own), the sid mark decides. No Valkey, an error or a slow answer
 * is unknown (undefined, one warning): fail-open.
 */
async function generationState(
    lineage: string,
    gen: unknown,
    sid: string | undefined,
): Promise<boolean | undefined> {
    if (typeof gen === "string" && gen) {
        const current = await liveGeneration("generation_check", lineage);
        if (current === undefined) return undefined;
        if (current !== null && current !== gen) return true;
    }
    return supersededState(sid);
}

/**
 * Whether a sealed handoff of `lineage` / `gen` is older than the lineage's live record: a later handoff
 * of the lineage stored another gen, so applying it would write the older session over the newer one. A
 * handoff with no gen is not judged by the record (its store failed or answered late, so a live record may be
 * its own) but by the sid mark of the session it installs: marked = a later handoff replaced it. Unknown (no
 * Valkey, error, slow: one warning) is false.
 */
export async function isHandoffSuperseded(
    lineage: string,
    gen: string | undefined,
    sid: string | undefined,
): Promise<boolean> {
    if (!gen) return isSessionSuperseded(sid);
    const current = await liveGeneration("handoff_check", lineage);
    return typeof current === "string" && current !== gen;
}

/**
 * Whether a session token belongs to a replaced session: true, false, or undefined when Valkey could not
 * say (one warning; the caller does not hold). A token with a lineage is judged by its generation (the sid
 * mark when the record does not decide or the token has no gen). A token without one (a cookie from before CHAOS-15079; removed by CHAOS-15109) keeps the sid mark, by
 * the access token's sid, or, when a transient refresh failure dropped the access token, by the sid the
 * cookie kept.
 */
export async function isSessionReplaced(token: {
    access_token?: unknown;
    sid?: unknown;
    lineage?: unknown;
    gen?: unknown;
}): Promise<boolean | undefined> {
    const kept = token.access_token ? undefined : token.sid;
    const sid = sessionIdOf(token) ?? (typeof kept === "string" && kept ? kept : undefined);
    if (typeof token.lineage === "string" && token.lineage) {
        return generationState(token.lineage, token.gen, sid);
    }
    return supersededState(sid);
}
