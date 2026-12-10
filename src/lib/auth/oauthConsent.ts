import "server-only";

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

export type ConsentRefusal = "invalid_request" | "refused" | "session_not_live" | "unavailable";

export type DescribeResult =
    | { readonly kind: "described"; readonly description: ConsentDescription }
    | { readonly kind: "refused"; readonly reason: ConsentRefusal };

export type DecideResult =
    | { readonly kind: "redirect"; readonly redirectTo: string }
    | { readonly kind: "refused"; readonly reason: ConsentRefusal };

const UNAVAILABLE = { kind: "refused", reason: "unavailable" } as const;

function refusalOf(status: number): ConsentRefusal {
    if (status === 400) return "invalid_request";
    if (status === 403) return "refused";
    if (status === 401) return "session_not_live";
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
    if (!response.ok) return refusalOf(response.status);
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

function isHttpUrl(value: string): boolean {
    try {
        const protocol = new URL(value).protocol;
        return protocol === "http:" || protocol === "https:";
    } catch {
        return false;
    }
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
    if (!redirectTo || !isHttpUrl(redirectTo)) return UNAVAILABLE;
    return { kind: "redirect", redirectTo };
}
