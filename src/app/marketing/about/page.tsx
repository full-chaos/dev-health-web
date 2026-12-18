import { PublicAction } from "@/components/marketing/PublicAction";
import Link from "next/link";

import { NoSurveillanceContract } from "@/components/NoSurveillanceContract";
import { LicenseLink, SELF_HOSTING_GUIDE_URL } from "@/components/marketing/SelfHosting";
import { CTA_LABELS } from "@/lib/design/cta";
import { marketingMetadata } from "@/lib/marketing-metadata";

export const metadata = marketingMetadata("/marketing/about");

const resourceLink = "text-sm text-(--accent-text) underline underline-offset-4";

export default function AboutPage() {
    return (
        <div className="mx-auto max-w-6xl space-y-12 px-4 pt-12 pb-20 sm:px-6 sm:pt-20">
            <section className="grid items-center gap-8 lg:grid-cols-[1.2fr_1fr] lg:gap-12">
                <div>
                    <p className="text-xs uppercase tracking-[0.15em] text-(--ink-muted)">
                        About Full Chaos Dev Health
                    </p>
                    <h1 className="mt-4 font-(--font-display) text-4xl leading-tight sm:text-5xl">
                        Why we built Dev Health
                    </h1>
                    <p className="mt-5 text-lg leading-relaxed">
                        Full Chaos Studios built Dev Health to help engineering teams see where
                        their effort goes and how delivery pressure affects their work.
                    </p>
                    <p className="mt-4 leading-relaxed text-(--ink-muted)">
                        When reviews slow down, trace the wait to the pull requests behind it. Ask
                        the team what got in the way. Single-person views support reflection and
                        coaching. We do not rank people.
                    </p>
                </div>
                <div className="rounded-3xl border border-(--accent)/30 bg-(--accent)/10 p-5 sm:p-8">
                    <p className="text-sm font-semibold text-(--accent-text)">Synthetic data</p>
                    <h2 className="mt-3 font-(--font-display) text-2xl">
                        Who can use the new checkout?
                    </h2>
                    <p className="mt-3 leading-relaxed">
                        The ticket still says “In Progress.” Follow the change from pull request to
                        deployment, then see how the answer changes when rollout records are
                        missing.
                    </p>
                    <PublicAction
                        action="sample"
                        href="/marketing/context-fabric/use-cases#investigation"
                        className="mt-6 inline-block rounded-full bg-(--accent) px-5 py-3 text-center text-sm font-semibold text-(--accent-foreground) hover:opacity-90"
                    >
                        {CTA_LABELS.seeSampleInvestigation}
                    </PublicAction>
                </div>
            </section>

            <NoSurveillanceContract />

            <div className="grid gap-8 border-t border-(--card-stroke) pt-8 md:grid-cols-2">
                <section>
                    <h2 className="font-(--font-display) text-2xl">Source and installation</h2>
                    <p className="mt-3 text-(--ink-muted)">
                        Self-hosting available. Review the license for permitted uses.
                    </p>
                    <div className="mt-4 flex flex-wrap gap-5">
                        <a
                            href="https://github.com/full-chaos/dev-health-ops"
                            className={resourceLink}
                        >
                            {CTA_LABELS.sourceOnGitHub}
                        </a>
                        <LicenseLink />
                        <PublicAction
                            native
                            action="guide"
                            href={SELF_HOSTING_GUIDE_URL}
                            className={resourceLink}
                        >
                            {CTA_LABELS.selfHostingGuide}
                        </PublicAction>
                    </div>
                </section>
                <section>
                    <h2 className="font-(--font-display) text-2xl">Data and privacy</h2>
                    <p className="mt-3 text-(--ink-muted)">
                        Check what Dev Health collects before you connect a repository, or send us a
                        question.
                    </p>
                    <div className="mt-4 flex flex-wrap gap-5">
                        <Link href="/marketing/security" className={resourceLink}>
                            {CTA_LABELS.securityAndDataHandling}
                        </Link>
                        <Link href="/marketing/privacy" className={resourceLink}>
                            {CTA_LABELS.privacyPolicy}
                        </Link>
                        <a href="mailto:support@fullchaos.studio" className={resourceLink}>
                            {CTA_LABELS.contactTheTeam}
                        </a>
                    </div>
                </section>
            </div>
        </div>
    );
}
