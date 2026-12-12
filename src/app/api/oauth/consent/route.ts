import { NextResponse } from "next/server";

import { auth } from "@/lib/auth";
import { consentReauth } from "@/lib/auth/consentReauth";
import { decideConsent } from "@/lib/auth/oauthConsent";
import { serviceBearer } from "@/lib/authServiceOutcome";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const log = logger.child({ module: "oauth-consent-route" });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const MAX_CSRF = 512;
const HEADERS = { "Cache-Control": "no-store" };

function answer(status: number, error: string): NextResponse {
    return NextResponse.json({ error }, { headers: HEADERS, status });
}

function expectedOrigin(request: Request): string {
    const configured = process.env.AUTH_URL ?? process.env.NEXTAUTH_URL;
    if (configured === undefined) return new URL(request.url).origin;
    try {
        return new URL(configured).origin;
    } catch {
        return "";
    }
}

function requestOrigin(request: Request): string | undefined {
    const origin = request.headers.get("origin");
    if (origin === null) return undefined;
    try {
        return new URL(origin).origin;
    } catch {
        return undefined;
    }
}

export async function POST(request: Request): Promise<NextResponse> {
    if (requestOrigin(request) !== expectedOrigin(request)) return answer(403, "forbidden");
    const session = await auth();
    if (!session) return answer(401, "authentication_required");
    if (session.user?.is_impersonating) return answer(403, "impersonating");
    const accessToken = serviceBearer(session);
    if (!accessToken) return answer(401, "authentication_required");

    let body: Record<string, unknown> = {};
    try {
        const value: unknown = await request.json();
        if (typeof value === "object" && value !== null) body = value as Record<string, unknown>;
    } catch {
        body = {};
    }
    const action = body["action"];
    const requestId = body["request_id"];
    const csrfToken = body["csrf_token"];
    if (
        (action !== "approve" && action !== "deny") ||
        typeof requestId !== "string" ||
        !UUID.test(requestId) ||
        typeof csrfToken !== "string" ||
        csrfToken.length === 0 ||
        csrfToken.length > MAX_CSRF
    ) {
        return answer(400, "invalid_request");
    }

    const result = await decideConsent({
        accessToken,
        action,
        csrfToken,
        requestId,
        signal: request.signal,
    });
    if (result.kind === "redirect") {
        log.info({ action, outcome: "success" }, "oauth consent decision");
        return NextResponse.json({ redirect_to: result.redirectTo }, { headers: HEADERS });
    }
    log.info({ action, outcome: result.reason }, "oauth consent decision");
    switch (result.reason) {
        case "invalid_request":
            return answer(400, "invalid_request");
        case "refused":
            return answer(403, "refused");
        case "session_ended":
        case "session_not_live":
            return NextResponse.json(
                {
                    error: "session_not_live",
                    sign_in: await consentReauth(result.reason, accessToken, requestId),
                },
                { headers: HEADERS, status: 401 },
            );
        case "unavailable":
            return answer(503, "unavailable");
    }
}
