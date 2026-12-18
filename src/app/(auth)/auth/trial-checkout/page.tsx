import Link from "next/link";
import { redirect } from "next/navigation";
import { TeamTrialSummary } from "@/components/auth/TeamTrialSummary";
import { CTA_LABELS } from "@/lib/design/cta";
import { continueToCheckout, trialWorkspace } from "./checkout";

type SearchParams = Promise<{ plan?: string; trial?: string }>;

export default async function TrialCheckoutPage({ searchParams }: { searchParams: SearchParams }) {
    const params = await searchParams;
    if (
        typeof params.plan !== "string" ||
        params.plan.toLowerCase() !== "team" ||
        params.trial !== "true"
    ) {
        redirect("/dashboard");
    }
    const orgId = await trialWorkspace();
    return (
        <section className="mx-auto max-w-md px-4 py-12 wrap-anywhere">
            <TeamTrialSummary title="Review your hosted Team trial" />
            <form
                action={continueToCheckout.bind(null, orgId)}
                className="flex flex-wrap items-center gap-4"
            >
                <button
                    type="submit"
                    className="rounded-full bg-(--accent) px-6 py-3 font-medium text-(--accent-foreground)"
                >
                    {CTA_LABELS.continue}
                </button>
                <Link href="/dashboard" className="underline underline-offset-4">
                    {CTA_LABELS.cancel}
                </Link>
            </form>
        </section>
    );
}
