"use client";

import { useId, useState } from "react";

import { Button } from "@/components/shared/Button";
import { isKnownScope, scopeLabel } from "@/lib/acr/scope-labels";
import {
    consentReauthPath,
    isAbsoluteHttpUrl,
    isConsentSignInPath,
} from "@/lib/auth/consentRedirect";
import { CTA_LABELS } from "@/lib/design/cta";
import { logger } from "@/lib/logger";

type State = "error" | "invalid" | "redirecting" | "refused" | "review" | "unavailable";

type Props =
    | {
          readonly clientName: string;
          readonly csrfToken: string;
          readonly initialState?: undefined;
          readonly organizationName: string;
          readonly requestId: string;
          readonly resource: string;
          readonly scope: string;
      }
    | {
          readonly clientName?: undefined;
          readonly csrfToken?: undefined;
          readonly initialState: Exclude<State, "error" | "redirecting" | "review">;
          readonly organizationName?: undefined;
          readonly requestId?: undefined;
          readonly resource?: undefined;
          readonly scope?: undefined;
      };

function copyOf(state: State): { readonly description: string; readonly title: string } {
    switch (state) {
        case "error":
            return {
                description: "We could not complete this request. Return to your application.",
                title: "Something went wrong",
            };
        case "invalid":
            return {
                description:
                    "This authorization link is invalid, or it belongs to another signed-in account. Return to your application and try again.",
                title: "Invalid request",
            };
        case "redirecting":
            return {
                description: "Please wait while we send you back to the application.",
                title: "Returning to the application",
            };
        case "refused":
            return {
                description:
                    "Application sign-in is not available for this session. Stop impersonating, or sign in to an organization, then try again from your application.",
                title: "Request refused",
            };
        case "review":
            return {
                description: "Review the access requested below before you continue.",
                title: "Authorize application",
            };
        case "unavailable":
            return {
                description:
                    "We could not reach the authorization service. Please try again shortly.",
                title: "Temporarily unavailable",
            };
    }
}

// An unreadable answer gives undefined, so the caller takes its own re-auth path; the log names no body text.
async function signInOf(response: Response): Promise<unknown> {
    try {
        return ((await response.json()) as { sign_in?: unknown } | null)?.sign_in;
    } catch (error: unknown) {
        logger.warn(
            {
                error: error instanceof Error ? error.name : typeof error,
                module: "oauth-consent",
                status: response.status,
            },
            "consent sign-in answer unreadable",
        );
        return undefined;
    }
}

export function OAuthConsentDecision(props: Props) {
    const [state, setState] = useState<State>(props.initialState ?? "review");
    const [submitting, setSubmitting] = useState(false);
    const descriptionId = useId();
    const copy = copyOf(state);

    async function decide(action: "approve" | "deny"): Promise<void> {
        if (!props.requestId) return;
        setSubmitting(true);
        try {
            const response = await fetch("/api/oauth/consent", {
                body: JSON.stringify({
                    action,
                    csrf_token: props.csrfToken,
                    request_id: props.requestId,
                }),
                headers: { "Content-Type": "application/json" },
                method: "POST",
                // The page sends no-referrer; same-origin keeps the Origin header the route checks.
                referrer: "",
                referrerPolicy: "same-origin",
            });
            if (response.status === 401) {
                const signIn = await signInOf(response);
                setState("redirecting");
                window.location.assign(
                    isConsentSignInPath(signIn) ? signIn : consentReauthPath(props.requestId),
                );
                return;
            }
            if (!response.ok) {
                setState(
                    response.status === 403
                        ? "refused"
                        : response.status === 400
                          ? "invalid"
                          : response.status === 503
                            ? "unavailable"
                            : "error",
                );
                return;
            }
            const result = (await response.json()) as { redirect_to?: unknown };
            if (!isAbsoluteHttpUrl(result.redirect_to)) {
                setState("error");
                return;
            }
            setState("redirecting");
            window.location.assign(result.redirect_to);
        } catch {
            setState("unavailable");
        } finally {
            setSubmitting(false);
        }
    }

    return (
        <main className="min-h-[100dvh] bg-background px-4 py-8 text-foreground sm:px-6 sm:py-12">
            <section className="mx-auto w-full max-w-2xl rounded-(--radius-lg) border border-(--card-stroke) bg-(--card-90) p-6 shadow-(--elevation-card) sm:p-8">
                <p className="text-label-caps text-(--ink-muted)">Application sign-in</p>
                <h1 className="mt-2 text-h1 font-semibold">{copy.title}</h1>
                <p id={descriptionId} className="mt-2 text-body text-(--ink-muted)">
                    {copy.description}
                </p>
                {props.requestId && state === "review" ? (
                    <div className="mt-6 space-y-6" aria-describedby={descriptionId}>
                        <section className="rounded-(--radius-md) border border-(--card-stroke) bg-background px-4 py-4">
                            <h2 className="text-h3 font-medium">{props.clientName}</h2>
                            <p className="mt-2 text-sm text-(--ink-muted)">
                                Organization: {props.organizationName}
                            </p>
                            <p className="mt-1 text-sm text-(--ink-muted)">
                                Resource: {props.resource}
                            </p>
                        </section>
                        <section className="rounded-(--radius-md) border border-(--card-stroke) bg-background px-4 py-4">
                            <h2 className="text-h3 font-medium">Requested access</h2>
                            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-(--ink-muted)">
                                <li>
                                    {scopeLabel(props.scope)}
                                    {isKnownScope(props.scope) ? null : (
                                        <>
                                            {" "}
                                            (<code className="font-mono">{props.scope}</code>)
                                        </>
                                    )}
                                </li>
                            </ul>
                        </section>
                        <div className="flex gap-3">
                            <Button
                                disabled={submitting}
                                onClick={() => void decide("deny")}
                                type="button"
                                variant="secondary"
                            >
                                {submitting ? "Working…" : "Deny"}
                            </Button>
                            <Button
                                disabled={submitting}
                                onClick={() => void decide("approve")}
                                type="button"
                                variant="primary"
                            >
                                {submitting ? "Working…" : CTA_LABELS.approve}
                            </Button>
                        </div>
                    </div>
                ) : null}
            </section>
        </main>
    );
}
