import { PublicAction } from "@/components/marketing/PublicAction";
import { CTA_LABELS } from "@/lib/design/cta";

export const SELF_HOSTING_GUIDE_URL = "https://docs.fullchaos.dev/operate/install/";
export const LICENSE_URL = "https://github.com/full-chaos/dev-health-ops/blob/main/LICENSE.md";

export function LicenseLink() {
    return (
        <a
            href={LICENSE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm text-(--accent-text) underline underline-offset-4"
        >
            {CTA_LABELS.license}
        </a>
    );
}

export function SelfHostingBadge() {
    return (
        <div className="hidden items-center gap-3 lg:flex">
            <span className="rounded-full border border-(--card-stroke) bg-(--card-70) px-2.5 py-1 text-xs text-(--ink-muted)">
                Self-hosting available
            </span>
            <LicenseLink />
        </div>
    );
}

const guideLink = "font-semibold text-(--accent-2) underline underline-offset-4";

export function SelfHostingSection({ showSalesContact = false }: { showSalesContact?: boolean }) {
    return (
        <section
            aria-labelledby="install-community"
            className="mx-auto max-w-7xl px-[min(6vw,1.5rem)] pb-20"
        >
            <div className="rounded-3xl border border-(--card-stroke) bg-(--card-80) p-[min(6vw,2.5rem)]">
                <h2
                    id="install-community"
                    className="text-center font-(--font-display) text-3xl sm:text-4xl"
                >
                    Install Community
                </h2>
                <p className="mx-auto mt-4 max-w-2xl text-center text-(--ink-muted)">
                    Run Dev Health on your infrastructure. Check the license for your intended use
                    before you install. You can open the guide without a hosted account.
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-4">
                    <PublicAction
                        native
                        action="guide"
                        href={SELF_HOSTING_GUIDE_URL}
                        className="rounded-xl bg-(--accent) px-5 py-3 text-sm font-semibold text-(--accent-foreground) transition hover:opacity-90"
                    >
                        {CTA_LABELS.selfHostingGuide}
                    </PublicAction>
                    <LicenseLink />
                    {showSalesContact && (
                        <a
                            href="mailto:support@fullchaos.studio"
                            className="text-sm font-semibold text-(--accent-2) hover:underline"
                        >
                            {CTA_LABELS.talkToSales}
                        </a>
                    )}
                </div>
                <ol className="mt-8 grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-6 border-t border-(--card-stroke) pt-6 text-sm leading-relaxed text-(--ink-muted)">
                    <li>
                        <h3 className="mb-2 text-base font-semibold text-foreground">
                            1. Choose an environment
                        </h3>
                        <a
                            className={guideLink}
                            href={SELF_HOSTING_GUIDE_URL + "local-evaluation/"}
                        >
                            {CTA_LABELS.evaluateLocally}
                        </a>{" "}
                        with Docker Compose, isolated storage and test credentials.{" "}
                        <a className={guideLink} href={SELF_HOSTING_GUIDE_URL + "production/"}>
                            {CTA_LABELS.installForProduction}
                        </a>{" "}
                        with the Helm chart, persistent databases and a queue.
                    </li>
                    <li>
                        <h3 className="mb-2 text-base font-semibold text-foreground">
                            2. Set up access
                        </h3>
                        <a
                            className={guideLink}
                            href="https://docs.fullchaos.dev/reference/cli/#create-the-first-admin"
                        >
                            {CTA_LABELS.createFirstAdmin}
                        </a>{" "}
                        on your own deployment. Use that account to set up your organization and
                        connect an authorized data source.
                    </li>
                    <li>
                        <h3 className="mb-2 text-base font-semibold text-foreground">
                            3. Check the data
                        </h3>
                        After migrations finish and workers are ready, sync one known repository or
                        project.{" "}
                        <a className={guideLink} href={SELF_HOSTING_GUIDE_URL + "verify-health/"}>
                            {CTA_LABELS.verifyFirstSync}
                        </a>{" "}
                        by checking that data freshness or coverage updates.
                    </li>
                </ol>
            </div>
        </section>
    );
}
