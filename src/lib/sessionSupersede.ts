import "server-only";
import { createHash } from "node:crypto";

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

type Operation = "mark" | "check";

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

/** Whether the session was marked within SUPERSEDE_TTL_SECONDS. Unknown (no id, no Valkey, error, slow) is false. */
export async function isSessionSuperseded(sid: string | undefined): Promise<boolean> {
    if (!sid) return Boolean(unavailable("check", "no_sid"));
    const redis = await getRedis();
    if (!redis) return Boolean(unavailable("check", "no_client"));
    return (await bounded("check", () => redis.exists(supersedeKey(sid)))) === 1;
}
