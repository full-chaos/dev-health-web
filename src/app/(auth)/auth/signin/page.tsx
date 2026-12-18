import { TeamTrialSummary } from "@/components/auth/TeamTrialSummary";
import { hasTeamTrialIntent } from "@/lib/team-trial";
import { withTrial, onboardedDestination } from "@/lib/onboarding/routing";
import { redirect } from "next/navigation";
import { auth, getAvailableSocialProviders } from "@/lib/auth";
import { LoginForm } from "@/components/auth/LoginForm";
import { AuthCard } from "@/components/auth/AuthCard";
import { SocialLoginError } from "@/components/auth/SocialLoginError";
import {
    appendCallbackUrl,
    isInviteAcceptTarget,
    safePostLoginRedirect,
} from "@/lib/post-login-redirect";
import { Notice } from "@/components/ui/Notice";

type SearchParams = Promise<{
    registered?: string;
    plan?: string;
    trial?: string;
    error?: string;
    from?: string;
    callbackUrl?: string;
    reauth?: string;
    /** CHAOS-12096: `partial` when sign-out could not revoke the Ops session. */
    signedOut?: string;
}>;

export default async function SignInPage({ searchParams }: { searchParams: SearchParams }) {
    const params = await searchParams;
    const trialIntent = hasTeamTrialIntent(params);
    const plan = trialIntent ? "team" : undefined;
    const callbackUrl = safePostLoginRedirect(params.callbackUrl);
    const signupHref = appendCallbackUrl(withTrial("/auth/signup", trialIntent), callbackUrl);

    const session = await auth();
    if (session?.user && params.from !== "reset" && params.reauth !== "consent") {
        if (session.user.needs_onboarding && !isInviteAcceptTarget(callbackUrl)) {
            redirect(withTrial("/auth/onboard", trialIntent));
        }
        redirect(callbackUrl ?? onboardedDestination(trialIntent));
    }

    const justRegistered = params.registered === "true";
    const socialError = params.error;
    const providers = getAvailableSocialProviders();

    return (
        <div className="flex min-h-screen flex-col items-center justify-center py-12 px-4 sm:px-6 lg:px-8 bg-[var(--background)]">
            {trialIntent && <TeamTrialSummary title="Continue your hosted Team trial" />}
            {justRegistered && (
                <div className="mb-4 w-full max-w-md p-3 text-sm text-(--positive) bg-(--positive)/12 rounded-md border border-(--positive)/30 text-center">
                    Account created successfully. Please sign in.
                    {trialIntent &&
                        " If verification is required, open the email link and return to this tab."}
                </div>
            )}
            {params.signedOut === "partial" && (
                <Notice variant="warn" live={false} centered className="mb-4 w-full max-w-md">
                    Signed out on this device; other sessions may stay active.
                </Notice>
            )}
            {socialError && (
                <Notice variant="danger" live={false} centered className="mb-4 w-full max-w-md">
                    <SocialLoginError error={socialError} />
                </Notice>
            )}
            <AuthCard
                trialIntent={trialIntent}
                signInHref={appendCallbackUrl(withTrial("/auth/signin", trialIntent), callbackUrl)}
                callbackUrl={callbackUrl}
                signUpHref={signupHref}
                providers={providers}
            >
                <LoginForm callbackUrl={callbackUrl} plan={plan} trialIntent={trialIntent} />
            </AuthCard>
        </div>
    );
}
