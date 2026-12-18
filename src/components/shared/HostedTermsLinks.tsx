import Link from "next/link";
import { CTA_LABELS } from "@/lib/design/cta";

export function HostedTermsLinks() {
    return (
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm text-(--accent-text) underline-offset-4">
            <Link className="underline" href="/marketing/terms#trials-and-billing">
                {CTA_LABELS.trialsAndBilling}
            </Link>
            <Link className="underline" href="/marketing/terms#cancellation">
                {CTA_LABELS.cancellationTerms}
            </Link>
            <Link className="underline" href="/marketing/terms#termination-and-data">
                {CTA_LABELS.exportAndDeletion}
            </Link>
        </div>
    );
}
