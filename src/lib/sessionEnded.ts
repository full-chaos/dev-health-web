import "server-only";
import { createHash } from "node:crypto";

import { logger } from "@/lib/logger";
import { processMemo } from "@/lib/processMemo";
import { getRedis } from "@/lib/redis";
import { ENDED_TTL_SECONDS } from "@/lib/sessionTiming";

/**
 * CHAOS-14892: a short record "this auth-service session was signed out". The revoke route writes it after
 * the Ops logout answered 200; a session read of a marked session serves no session (auth.ts), so a copy of
 * the cookie replayed after a complete sign-out names no user. After the mark, the periodic validation ends
 * such a session (a refused session serves no user). Kept apart from the 14884 supersede hold
 * (sessionSupersede.ts): its own key prefix, never a hold. Fail-open: without Valkey nothing is marked or
 * checked, with a warning at most once a minute per process. Each warning carries unavailable_checks: the unknown
 * checks since the previous warning, itself included (a number only; CHAOS-14947, D6465).
 */

// The mark's life (sessionTiming.ts): the validation backoff cap plus one interval, so the mark outlives the longest
// validation wait (CHAOS-14948).
export { ENDED_TTL_SECONDS };
const CALL_DEADLINE_MS = 250;
const WARN_EVERY_MS = 60_000;
const KEY_PREFIX = "web:session-ended:";

/** The Valkey key of a signed-out session id: a hash, never the id itself. */
export function endedKey(sid: string): string {
    return KEY_PREFIX + createHash("sha256").update(sid).digest("hex");
}

type Operation = "mark" | "check";
// Per process, not per bundle: Next compiles the proxy and the route handlers into separate bundles.
// Bounded by design: only 2 fixed keys are ever written.
const warnState = processMemo<number>("sessionEndedWarn");

function unavailable(
    operation: Operation,
    reason: "no_sid" | "no_client" | "timeout" | "error",
): undefined {
    if (operation === "check") {
        warnState.set("unavailableChecks", (warnState.get("unavailableChecks") ?? 0) + 1);
    }
    const now = Date.now();
    if (now - (warnState.get("lastWarnAt") ?? Number.NEGATIVE_INFINITY) < WARN_EVERY_MS) {
        return undefined;
    }
    warnState.set("lastWarnAt", now);
    const unavailableChecks = warnState.get("unavailableChecks") ?? 0;
    warnState.set("unavailableChecks", 0);
    logger.warn(
        { module: "session-ended", operation, reason, unavailable_checks: unavailableChecks },
        "session sign-out record unavailable",
    );
    return undefined;
}

async function bounded<T>(operation: Operation, call: () => Promise<T>): Promise<T | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), CALL_DEADLINE_MS);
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

/** Marks a signed-out session for ENDED_TTL_SECONDS. Never throws; a failure leaves it unmarked. */
export async function markSessionEnded(sid: string | undefined): Promise<void> {
    if (!sid) return unavailable("mark", "no_sid");
    const redis = await getRedis();
    if (!redis) return unavailable("mark", "no_client");
    await bounded("mark", () => redis.set(endedKey(sid), "1", "EX", ENDED_TTL_SECONDS));
}

/** Whether the session was signed out within ENDED_TTL_SECONDS. Unknown (no id, no Valkey, error, slow) is false. */
export async function isSessionEnded(sid: string | undefined): Promise<boolean> {
    if (!sid) return false;
    const redis = await getRedis();
    if (!redis) return Boolean(unavailable("check", "no_client"));
    return (await bounded("check", () => redis.exists(endedKey(sid)))) === 1;
}
