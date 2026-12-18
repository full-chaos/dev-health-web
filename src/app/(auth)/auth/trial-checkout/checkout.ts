import "server-only";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { getSubscription, startTrialCheckout } from "@/lib/billing/actions";
import { withTrial } from "@/lib/onboarding/routing";
import { TEAM_ONBOARD } from "@/lib/team-trial";

export async function trialWorkspace(expectedOrg?: string) {
    const user = (await auth())?.user;
    if (!user) redirect(withTrial("/auth/signin", true));
    if (user.is_impersonating) redirect("/dashboard");
    if (!user.org_id || user.needs_onboarding) redirect(TEAM_ONBOARD);
    if (
        (expectedOrg !== undefined && expectedOrg !== user.org_id) ||
        (!user.is_superuser && user.role !== "owner" && user.role !== "admin")
    ) {
        redirect("/dashboard");
    }

    const subscription = await getSubscription();
    if (subscription.error || subscription.data === undefined)
        redirect("/dashboard?trial=checkout_failed");
    if (subscription.data !== null) redirect("/org/admin/settings");
    return user.org_id;
}

// The page read never starts a checkout. Recheck the workspace on submission
// because the active organization or subscription may have changed in another tab.
export async function continueToCheckout(orgId: string) {
    "use server";
    if (typeof orgId !== "string" || !orgId.trim()) redirect("/dashboard");
    await trialWorkspace(orgId);
    const checkout = await startTrialCheckout();
    if (checkout.error || !checkout.data?.url) redirect("/dashboard?trial=checkout_failed");
    redirect(checkout.data.url);
}
