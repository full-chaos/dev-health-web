"use server";

import { AdminApiError } from "@/lib/admin/api";
import { getToken } from "@/lib/admin/server/_shared";
import { auth, sealSessionHandoff } from "@/lib/auth";
import { servicePairFields } from "@/lib/authServicePair";
import { readExchangeAnswer, wireConfigFromEnv } from "@/lib/authServiceWire";
import { logger } from "@/lib/logger";
import { getBackendUrl } from "@/lib/origin";
import { deadlineFetch } from "@/lib/serverDeadline";
import { advanceGeneration, markSessionSuperseded, sessionIdOf } from "@/lib/sessionSupersede";

/**
 * CHAOS-14917: accepts an organization invite for the signed-in user. The page calls it on a click
 * only. The backend adds the membership and answers a token pair for the new organization; the pair
 * reaches the page only sealed (CHAOS-12088). The invite token is never logged.
 */

const log = logger.child({ module: "accept-invite" });

/** go-api's bound on the token (internal/api/session/invites_provision.go maxAcceptTokenBytes). */
const MAX_TOKEN_BYTES = 256;

export type AcceptInviteReason =
    "expired" | "used" | "wrong_account" | "unverified" | "invalid" | "failed" | "signin";

export type AcceptInviteResult =
    { ok: true; orgId: string; sessionHandoff: string } | { ok: false; reason: AcceptInviteReason };

// go-api answers expired, used and revoked invites alike: 400 "Invalid or expired invite".
function refusalReason(status: number, message: unknown): AcceptInviteReason {
    if (status === 401) return "signin";
    if (status === 400 && message === "Invalid or expired invite") return "expired";
    if (status === 400 && message === "User is already a member of this organization")
        return "used";
    if (status === 403 && message === "invite_email_mismatch") return "wrong_account";
    if (status === 403 && message === "invite_email_unverified") return "unverified";
    if (status === 404 || status === 422) return "invalid";
    return "failed";
}

export async function acceptInvite(token: string): Promise<AcceptInviteResult> {
    let bearer: string;
    try {
        bearer = await getToken();
    } catch (error) {
        if (error instanceof AdminApiError) return { ok: false, reason: "signin" };
        throw error;
    }
    const session = await auth();
    if (!session?.user) return { ok: false, reason: "signin" };
    // While impersonating, the token pair is the administrator's: no membership is added for it.
    if (session.user.is_impersonating) return { ok: false, reason: "failed" };
    if (
        typeof token !== "string" ||
        token === "" ||
        new TextEncoder().encode(token).length > MAX_TOKEN_BYTES
    ) {
        return { ok: false, reason: "invalid" };
    }

    let response: Response;
    try {
        response = await deadlineFetch("write", "accept invite")(
            `${getBackendUrl()}/api/v1/auth/accept-invite`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${bearer}`,
                },
                body: JSON.stringify({ token }),
                cache: "no-store",
            },
        );
    } catch (error) {
        log.error({ errorName: (error as Error)?.name }, "accept invite: the call failed");
        return { ok: false, reason: "failed" };
    }

    const data = (await response.json().catch((error: unknown) => {
        log.warn(
            { status: response.status, errorName: (error as Error)?.name },
            "accept invite: the answer was not JSON",
        );
        return null;
    })) as {
        access_token?: unknown;
        refresh_token?: unknown;
        expires_in?: unknown;
        org_id?: unknown;
        role?: unknown;
        session_access_token?: unknown;
        detail?: { message?: unknown } | unknown;
    } | null;
    if (!response.ok) {
        const message =
            data?.detail && typeof data.detail === "object"
                ? (data.detail as { message?: unknown }).message
                : undefined;
        const reason = refusalReason(response.status, message);
        log.warn({ status: response.status, reason }, "accept invite: the call was refused");
        return { ok: false, reason };
    }

    const orgId = typeof data?.org_id === "string" ? data.org_id : "";
    if (typeof data?.access_token !== "string" || !data.access_token || !orgId) {
        log.error(
            { status: response.status },
            "accept invite: the answer carried no token pair; session not changed",
        );
        return { ok: false, reason: "failed" };
    }
    const read = await readExchangeAnswer(
        { accessToken: data.access_token, sessionAccessToken: data.session_access_token },
        wireConfigFromEnv(),
        "accept_invite",
    );
    if (read.kind !== "read") {
        log.error(
            { status: response.status, read: read.kind },
            "accept invite: the access token did not verify; session not changed",
        );
        return { ok: false, reason: "failed" };
    }
    // CHAOS-15079: the new generation is stored before the browser gets the handoff that carries it.
    const generation = await advanceGeneration(session.session_lineage);
    let sessionHandoff: string;
    try {
        sessionHandoff = await sealSessionHandoff(
            "activeOrg",
            {
                access_token: data.access_token,
                refresh_token:
                    typeof data.refresh_token === "string" ? data.refresh_token : undefined,
                expires_in: typeof data.expires_in === "number" ? data.expires_in : undefined,
                user: {
                    org_id: orgId,
                    role: typeof data.role === "string" ? data.role : undefined,
                    // The answer names no superuser flag: the session's own is kept.
                    is_superuser: session.user.is_superuser === true,
                },
                ...servicePairFields(read),
            },
            session.user.id ?? "",
            generation,
        );
    } catch (error) {
        log.error(
            { errorName: (error as Error)?.name },
            "accept invite: could not seal the new token pair; session not changed",
        );
        return { ok: false, reason: "failed" };
    }
    // The session gets a new pair: mark the old one first, so a read in flight with the old cookie
    // cannot write the old pair back (CHAOS-14884).
    await markSessionSuperseded(sessionIdOf(session));
    return { ok: true, orgId, sessionHandoff };
}
