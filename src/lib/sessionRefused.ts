import "server-only";
import { createHash } from "node:crypto";

import { logger } from "@/lib/logger";
import { processMemo } from "@/lib/processMemo";
import { getRedis } from "@/lib/redis";
import { sessionIdOf } from "@/lib/sessionSupersede";
import { refusedTtlSeconds } from "@/lib/sessionTiming";

/**
 * CHAOS-14956: a short record "the backend refused this auth-service session". The read in which the backend refuses the
 * session (a validation refusal: authValidationMemo.ts; a status read 401 of an impersonating session: auth.ts) writes it
 * before it answers; every later session read and update of a cookie that carries the refused sid is refused as that read
 * refused it (auth.ts read guards), so a copy of the pre-refusal cookie cannot come back: not by a write that lands later
 * (a start-handoff update answered 503), not by a server read that cannot write a cookie, not on another pod. The key holds
 * the sha256 of the access token's sid claim (never the raw id), apart from the sign-out mark (sessionEnded.ts): a refused
 * session keeps its dead token, it is never cleared. Life: refusedTtlSeconds (sessionTiming.ts). Fail-open, as the
 * sign-out mark (D6465): without Valkey nothing is marked or checked, with a warning at most once a minute per process that
 * carries unavailable_checks (the unknown checks since the previous warning, itself included; a number only).
 */

const CALL_DEADLINE_MS = 250;
const WARN_EVERY_MS = 60_000;
const KEY_PREFIX = "web:session-refused:";

/** The Valkey key of a refused session id: a hash, never the id itself. */
export function refusedKey(sid: string): string {
    return KEY_PREFIX + createHash("sha256").update(sid).digest("hex");
}

/** The signed exp claim (seconds) of an access token, read without a check (as the sid); undefined when it has none. */
export function accessExpSecondsOf(accessToken: unknown): number | undefined {
    if (typeof accessToken !== "string") return undefined;
    const payload = accessToken.split(".")[1];
    if (!payload) return undefined;
    try {
        const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as unknown;
        const exp = (claims as { exp?: unknown } | null)?.exp;
        return typeof exp === "number" && Number.isFinite(exp) ? exp : undefined;
    } catch {
        return undefined;
    }
}

type Operation = "mark" | "check";
// Per process, not per bundle: Next compiles the proxy and the route handlers into separate bundles.
// Bounded by design: only 2 fixed keys are ever written.
const warnState = processMemo<number>("sessionRefusedWarn");

function unavailable(
    operation: Operation,
    reason: "no_sid" | "no_client" | "not_ready" | "timeout" | "error",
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
        { module: "session-refused", operation, reason, unavailable_checks: unavailableChecks },
        "session refusal record unavailable",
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

/**
 * Marks the session of a refused access token (the administrator's, never a delegated one), for refusedTtlSeconds of its
 * signed exp. Call it before the refusal drops the token. Never throws; a failure leaves it unmarked.
 * The SET goes out only on a ready connection: a command issued while the client connects or reconnects waits in the
 * offline queue and runs when the socket is ready, after the 250 ms deadline made this write fail open, so it would create
 * a mark later. The life is read from the clock when the SET goes out, not when the read started.
 */
export async function markSessionRefused(accessToken: unknown): Promise<void> {
    const sid = sessionIdOf({ access_token: accessToken });
    if (!sid) return unavailable("mark", "no_sid");
    const redis = await getRedis();
    if (!redis) return unavailable("mark", "no_client");
    if (redis.status !== "ready") return unavailable("mark", "not_ready");
    const seconds = refusedTtlSeconds(accessExpSecondsOf(accessToken), Date.now());
    await bounded("mark", () => redis.set(refusedKey(sid), "1", "EX", seconds));
}

/** Whether the backend refused the session within its mark's life. Unknown (no id, no Valkey, error, slow) is false. */
export async function isSessionRefused(sid: string | undefined): Promise<boolean> {
    if (!sid) return false;
    const redis = await getRedis();
    if (!redis) return Boolean(unavailable("check", "no_client"));
    return (await bounded("check", () => redis.exists(refusedKey(sid)))) === 1;
}
