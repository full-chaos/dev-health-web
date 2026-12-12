import "server-only";

import { isAbsoluteHttpUrl } from "@/lib/auth/consentRedirect";
import { getBackendUrl } from "@/lib/origin";
import { deadlineFetch } from "@/lib/serverDeadline";

export type ConsentDescription = {
    readonly audience: string;
    readonly clientClass: string;
    readonly clientId: string;
    readonly clientName: string;
    readonly csrfToken: string;
    readonly firstParty: boolean;
    readonly resource: string;
    readonly scope: string;
};

export type ConsentRefusal =
    "invalid_request" | "refused" | "session_ended" | "session_not_live" | "unavailable";

export type DescribeResult =
    | { readonly kind: "described"; readonly description: ConsentDescription }
    | { readonly kind: "refused"; readonly reason: ConsentRefusal };

export type DecideResult =
    | { readonly kind: "redirect"; readonly redirectTo: string }
    | { readonly kind: "refused"; readonly reason: ConsentRefusal };

const UNAVAILABLE = { kind: "refused", reason: "unavailable" } as const;

const MAX_REFUSAL_BODY_BYTES = 4096;
const SESSION_ENDED_CODES = new Set(["session_revoked", "session_expired"]);

async function boundedText(response: Response): Promise<string | undefined> {
    const reader = response.body?.getReader();
    if (!reader) return undefined;
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > MAX_REFUSAL_BODY_BYTES) {
                await reader.cancel();
                return undefined;
            }
            chunks.push(value);
        }
    } catch {
        return undefined;
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, at);
        at += chunk.byteLength;
    }
    return new TextDecoder().decode(bytes);
}

// Only a 401 that says the session itself ended (not an expired access token a refresh can save) is "session_ended".
async function sessionRefusal(response: Response): Promise<ConsentRefusal> {
    const raw = await boundedText(response);
    if (raw === undefined) return "session_not_live";
    try {
        const parsed: unknown = JSON.parse(raw);
        const code =
            typeof parsed === "object" && parsed !== null
                ? (parsed as Record<string, unknown>)["reason_code"]
                : undefined;
        return typeof code === "string" && SESSION_ENDED_CODES.has(code)
            ? "session_ended"
            : "session_not_live";
    } catch {
        return "session_not_live";
    }
}

async function refusalOf(response: Response): Promise<ConsentRefusal> {
    if (response.status === 400) return "invalid_request";
    if (response.status === 403) return "refused";
    if (response.status === 401) return sessionRefusal(response);
    return "unavailable";
}

async function post(
    accessToken: string,
    form: Record<string, string>,
    signal?: AbortSignal,
): Promise<{ readonly body: unknown } | ConsentRefusal> {
    let response: Response;
    try {
        response = await deadlineFetch("auth")(`${getBackendUrl()}/oauth/authorize`, {
            body: new URLSearchParams(form).toString(),
            cache: "no-store",
            headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/x-www-form-urlencoded",
            },
            method: "POST",
            ...(signal ? { signal } : {}),
        });
    } catch {
        return "unavailable";
    }
    if (!response.ok) return refusalOf(response);
    try {
        return { body: await response.json() };
    } catch {
        return "unavailable";
    }
}

function text(value: unknown): string | undefined {
    return typeof value === "string" && value.length > 0 ? value : undefined;
}

export async function describeConsent(input: {
    readonly accessToken: string;
    readonly requestId: string;
    readonly signal?: AbortSignal;
}): Promise<DescribeResult> {
    const answer = await post(
        input.accessToken,
        { action: "describe", request_id: input.requestId },
        input.signal,
    );
    if (typeof answer === "string") return { kind: "refused", reason: answer };
    const b = (answer.body ?? {}) as Record<string, unknown>;
    const clientId = text(b["client_id"]);
    const clientName = text(b["client_name"]);
    const clientClass = text(b["client_class"]);
    const resource = text(b["resource"]);
    const audience = text(b["audience"]);
    const scope = text(b["scope"]);
    const csrfToken = text(b["csrf_token"]);
    const firstParty = b["first_party"];
    if (
        !clientId ||
        !clientName ||
        !clientClass ||
        !resource ||
        !audience ||
        !scope ||
        !csrfToken ||
        typeof firstParty !== "boolean"
    ) {
        return UNAVAILABLE;
    }
    return {
        kind: "described",
        description: {
            audience,
            clientClass,
            clientId,
            clientName,
            csrfToken,
            firstParty,
            resource,
            scope,
        },
    };
}

export async function decideConsent(input: {
    readonly accessToken: string;
    readonly action: "approve" | "deny";
    readonly csrfToken: string;
    readonly requestId: string;
    readonly signal?: AbortSignal;
}): Promise<DecideResult> {
    const answer = await post(
        input.accessToken,
        { action: input.action, csrf_token: input.csrfToken, request_id: input.requestId },
        input.signal,
    );
    if (typeof answer === "string") return { kind: "refused", reason: answer };
    const redirectTo = text((answer.body as Record<string, unknown> | null)?.["redirect_to"]);
    if (!redirectTo || !isAbsoluteHttpUrl(redirectTo)) return UNAVAILABLE;
    return { kind: "redirect", redirectTo };
}
