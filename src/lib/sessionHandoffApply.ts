import { logger } from "@/lib/logger";

const log = logger.child({ module: "session-handoff-apply" });

export const SESSION_HANDOFF_TRIES = 3;

type Update = (data: { sessionHandoff?: string }) => Promise<unknown>;

/** The organization the session cookie holds now: a fresh read, never a cached one. */
async function sessionOrgId(): Promise<string | undefined> {
    try {
        const res = await fetch("/api/auth/session", {
            cache: "no-store",
            credentials: "same-origin",
        });
        if (!res.ok) return undefined;
        const body = (await res.json()) as { user?: { org_id?: unknown } } | null;
        return typeof body?.user?.org_id === "string" ? body.user.org_id : undefined;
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
 */
export async function applyOrgSessionHandoff(
    update: Update,
    sessionHandoff: string | undefined,
    targetOrgId: string,
): Promise<boolean> {
    for (let attempt = 1; attempt <= SESSION_HANDOFF_TRIES; attempt += 1) {
        await update({ sessionHandoff });
        const orgId = await sessionOrgId();
        if (orgId === targetOrgId) return true;
        log.warn(
            {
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
