import { TRIAL_CHECKOUT, withTrial } from "@/lib/onboarding/routing";
import { isInviteAcceptTarget, safePostLoginRedirect } from "@/lib/post-login-redirect";

export const TEAM_ONBOARD = withTrial("/auth/onboard", true);

type TrialParams = {
    plan?: string;
    trial?: string;
    callbackUrl?: string;
    from?: string;
    reauth?: string;
};

export function hasTeamTrialIntent(params: TrialParams): boolean {
    if (
        params.from === "reset" ||
        params.reauth === "consent" ||
        isInviteAcceptTarget(safePostLoginRedirect(params.callbackUrl))
    )
        return false;
    // Recover intent when the proxy sends a signed-out visitor to sign-in. Never
    // follow an auth callback as a URL. Only recognize the two fixed trial paths.
    return (
        (typeof params.plan === "string" &&
            params.plan.toLowerCase() === "team" &&
            params.trial === "true") ||
        params.callbackUrl === TRIAL_CHECKOUT ||
        params.callbackUrl === TEAM_ONBOARD
    );
}
