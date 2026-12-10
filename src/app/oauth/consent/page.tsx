import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { OAuthConsentDecision } from "@/components/oauth/OAuthConsentDecision";
import { getCurrentOrg } from "@/lib/admin/server/orgs";
import { auth } from "@/lib/auth";
import { decideConsent, describeConsent } from "@/lib/auth/oauthConsent";
import { serviceBearer } from "@/lib/authServiceOutcome";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { referrer: "no-referrer" };

const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

type SearchParams = Promise<{ request_id?: string }>;
type FailureState = "invalid" | "refused" | "unavailable";

export default async function OAuthConsentPage({
    searchParams,
}: {
    readonly searchParams: SearchParams;
}) {
    const requestId = (await searchParams).request_id;
    if (!requestId || !REQUEST_ID.test(requestId)) {
        return <OAuthConsentDecision initialState="invalid" />;
    }
    const signIn = `/auth/signin?callbackUrl=${encodeURIComponent(`/oauth/consent?request_id=${requestId}`)}`;

    const session = await auth();
    if (!session || !session.user?.id) redirect(signIn);
    if (session.user?.is_impersonating) return <OAuthConsentDecision initialState="refused" />;
    const accessToken = serviceBearer(session);
    if (!accessToken) redirect(signIn);

    const described = await describeConsent({ accessToken, requestId });
    if (described.kind === "refused") {
        if (described.reason === "session_not_live") redirect(signIn);
        const state: FailureState =
            described.reason === "invalid_request"
                ? "invalid"
                : described.reason === "refused"
                  ? "refused"
                  : "unavailable";
        return <OAuthConsentDecision initialState={state} />;
    }
    const { description } = described;

    // first_party comes from ACP's registry via describe, never from the URL or a form.
    if (description.firstParty) {
        const decided = await decideConsent({
            accessToken,
            action: "approve",
            csrfToken: description.csrfToken,
            requestId,
        });
        if (decided.kind === "redirect") redirect(decided.redirectTo);
        return (
            <OAuthConsentDecision
                initialState={decided.reason === "refused" ? "refused" : "unavailable"}
            />
        );
    }

    const org = await getCurrentOrg().catch(() => undefined);
    const organizationName = org?.data?.name || session.user.org_id || "your organization";
    return (
        <OAuthConsentDecision
            clientName={description.clientName}
            csrfToken={description.csrfToken}
            organizationName={organizationName}
            requestId={requestId}
            resource={description.resource}
            scope={description.scope}
        />
    );
}
