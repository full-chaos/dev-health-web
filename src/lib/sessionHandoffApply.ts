import { getSession } from "next-auth/react";

import { logger } from "@/lib/logger";

export const SESSION_HANDOFF_TRIES = 3;
/** CHAOS-14898: the longest a switch waits for the session provider to leave "loading". */
export const SESSION_READY_BOUND_MS = 15_000;

type Update = (data: { sessionHandoff?: string }) => Promise<unknown>;

/**
 * The organization the session cookie holds now, read through the next-auth client: its session
 * calls are queued in this tab (patches/next-auth@5.0.0-beta.32.patch), so this read starts after the
 * update answered, and every call fetches the session again (the answer is never cached). A failed
 * read is undefined: a miss, never a confirm.
 */
async function sessionOrgId(): Promise<string | undefined> {
    try {
        const session = await getSession({ broadcast: false });
        const orgId: unknown = session?.user?.org_id;
        return typeof orgId === "string" ? orgId : undefined;
    } catch {
        return undefined;
    }
}

const cut = (id: string | undefined) => (id ? id.slice(0, 8) : "none");

/**
 * CHAOS-14882: applies a sealed activeOrg handoff and confirms the session holds the target
 * organization. A session read that was in flight when the update answered can land later and
 * write the old session back; the same handoff is then applied again while it lives (at most
 * SESSION_HANDOFF_TRIES updates). False when the session never showed the target organization.
 *
 * CHAOS-14898: next-auth's update() returns nothing, without a request, while its provider is
 * loading. `sessionReady` resolves when the provider has left "loading" (false at the bound); the
 * switch waits on it before each update and after an update that answered nothing, and stops with
 * one loud line when the bound wins.
 */
export async function applyOrgSessionHandoff(
    update: Update,
    sessionHandoff: string | undefined,
    targetOrgId: string,
    sessionReady: () => Promise<boolean>,
): Promise<boolean> {
    const boundWon = (attempt: number) => {
        logger.error(
            {
                module: "session-handoff-apply",
                reason: "session_provider_loading_bound",
                attempt,
                bound_ms: SESSION_READY_BOUND_MS,
            },
            "the session provider did not leave loading in time; the switch update was not sent",
        );
        return false;
    };
    for (let attempt = 1; attempt <= SESSION_HANDOFF_TRIES; attempt += 1) {
        if (!(await sessionReady())) return boundWon(attempt);
        const updated = await update({ sessionHandoff });
        if (!updated && !(await sessionReady())) return boundWon(attempt);
        const orgId = await sessionOrgId();
        if (orgId === targetOrgId) return true;
        logger.warn(
            {
                module: "session-handoff-apply",
                attempt,
                tries: SESSION_HANDOFF_TRIES,
                want_org: cut(targetOrgId),
                got_org: cut(orgId),
            },
            "session does not hold the switched organization after the update",
        );
    }
    return false;
}
