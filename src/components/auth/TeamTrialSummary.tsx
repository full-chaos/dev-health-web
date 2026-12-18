import Link from "next/link";
import { HostedTermsLinks } from "@/components/shared/HostedTermsLinks";
import { CTA_LABELS } from "@/lib/design/cta";

export function TeamTrialSummary({ title }: { title: string }) {
    return (
        <div className="mb-6 w-full max-w-md space-y-3 text-sm leading-relaxed text-(--ink-muted)">
            <h1 className="font-(--font-display) text-3xl leading-tight text-balance text-foreground">
                {title}
            </h1>
            <p>
                Creating an account does not start billing. If your workspace had a previous trial,
                checkout may offer a paid subscription only.
            </p>
            <p>
                At checkout, check the price, payment requirements and first billing date. If a
                trial is offered, review when it ends and how to cancel before confirming.
            </p>
            <HostedTermsLinks />
            <div className="flex flex-wrap gap-x-4 gap-y-2 text-(--accent-text) underline-offset-4">
                <a className="underline" href="mailto:support@fullchaos.studio">
                    {CTA_LABELS.contactForPricing}
                </a>
                <Link className="underline" href="/marketing/terms">
                    {CTA_LABELS.termsOfService}
                </Link>
                <Link className="underline" href="/marketing/privacy">
                    {CTA_LABELS.privacyPolicy}
                </Link>
            </div>
        </div>
    );
}
