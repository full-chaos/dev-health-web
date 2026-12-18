import { TeamTrialSummary } from "@/components/auth/TeamTrialSummary";
import { hasTeamTrialIntent } from "@/lib/team-trial";
import { withTrial } from "@/lib/onboarding/routing";
import { SignupForm } from "@/components/auth/SignupForm";
import { AuthCard } from "@/components/auth/AuthCard";
import { getAvailableSocialProviders } from "@/lib/auth";
import { appendCallbackUrl, safePostLoginRedirect } from "@/lib/post-login-redirect";

type SearchParams = Promise<{ plan?: string; trial?: string; callbackUrl?: string }>;

export default async function SignUpPage({ searchParams }: { searchParams: SearchParams }) {
    const params = await searchParams;
    const trialIntent = hasTeamTrialIntent(params);
    const plan = trialIntent ? "team" : undefined;
    const callbackUrl = safePostLoginRedirect(params.callbackUrl);
    const signInHref = appendCallbackUrl(withTrial("/auth/signin", trialIntent), callbackUrl);
    const providers = getAvailableSocialProviders();

    return (
        <div className="flex min-h-screen flex-col items-center justify-center py-12 px-4 sm:px-6 lg:px-8 bg-[var(--background)]">
            {trialIntent && <TeamTrialSummary title="Start your hosted Team trial" />}
            <AuthCard
                trialIntent={trialIntent}
                signUpHref={appendCallbackUrl(withTrial("/auth/signup", trialIntent), callbackUrl)}
                callbackUrl={callbackUrl}
                signInHref={signInHref}
                providers={providers}
            >
                <SignupForm callbackUrl={callbackUrl} plan={plan} trialIntent={trialIntent} />
            </AuthCard>
        </div>
    );
}
