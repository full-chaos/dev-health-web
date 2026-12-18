import type { Metadata } from "next";
import Link from "next/link";
import { NoSurveillanceContract } from "@/components/NoSurveillanceContract";
import { RoleCard, type RoleCardProps } from "@/components/marketing/RoleCard";
import { CTA_LABELS } from "@/lib/design/cta";
import { SelfHostingSection } from "@/components/marketing/SelfHosting";

export const metadata: Metadata = {
    title: "For CTO / Architecture — Full Chaos Dev Health",
    description: "See where change pressure is compounding architectural risk.",
};

const SURFACES: RoleCardProps[] = [
    {
        title: "Where do risk signals overlap?",
        description: "Look for components with rising churn and complexity.",
        example:
            "Checkout changed in nine releases while branching logic grew. Review those changes together and decide where extra tests would help.",
        destination: "Compounding Risk",
        href: "/risk/compounding",
        icon: (
            <svg
                xmlns="http://www.w3.org/2000/svg"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
            >
                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                <line x1="12" y1="9" x2="12" y2="13" />
                <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
        ),
    },
    {
        title: "What added complexity?",
        description: "Compare a component over time and inspect the changes behind the trend.",
        example:
            "Checkout validation added six branches in two releases. Check whether they handle distinct payment rules before simplifying the code.",
        destination: "Complexity",
        href: "/complexity",
        icon: (
            <svg
                xmlns="http://www.w3.org/2000/svg"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
            >
                <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
            </svg>
        ),
    },
    {
        title: "Where is knowledge concentrated?",
        description: "Review how widely a component’s maintenance is shared.",
        example:
            "One team made nearly all checkout edits this quarter. Check the runbook and arrange a cross-team review before the next migration.",
        destination: "Churn and Ownership",
        href: "/code",
        icon: (
            <svg
                xmlns="http://www.w3.org/2000/svg"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
            >
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
        ),
    },
    {
        title: "Which changes deserve a closer look?",
        description: "Inspect frequently changed files and the related pull requests.",
        example:
            "The checkout adapter changed in six of the last eight releases. Review the linked changes for repeated edits to the same boundary.",
        destination: "Hotspots",
        href: "/complexity?tab=hotspots",
        icon: (
            <svg
                xmlns="http://www.w3.org/2000/svg"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
            >
                <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
            </svg>
        ),
    },
    {
        title: "What changed before the incident?",
        description:
            "Compare deployment and incident timelines, then check the suspected connection.",
        example:
            "Build 87 deployed at 10:42 UTC. Checkout errors rose at 10:56. Compare affected versions and traffic before attributing the incident to the deploy.",
        destination: "Incident Correlation",
        href: "/incident-correlation",
        icon: (
            <svg
                xmlns="http://www.w3.org/2000/svg"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
            >
                <path d="M18.36 6.64a9 9 0 1 1-12.73 0" />
                <line x1="12" y1="2" x2="12" y2="12" />
            </svg>
        ),
    },
];

export default function CTOArchitecturePage() {
    return (
        <>
            <header className="mx-auto max-w-3xl px-[min(6vw,1.5rem)] pt-12 pb-12 text-center sm:pt-20">
                <p className="text-xs uppercase tracking-[0.15em] text-(--ink-muted)">
                    For CTO / Architecture
                </p>
                <h1 className="mt-6 font-(--font-display) text-4xl leading-tight text-balance sm:text-5xl lg:text-6xl">
                    Which changes deserve a{" "}
                    <span className="text-(--accent-text)">closer review?</span>
                </h1>
                <p className="mx-auto mt-6 max-w-2xl text-lg text-(--ink-muted)">
                    Find files with concentrated change and rising complexity. Inspect the pull
                    requests behind them and compare the timeline with incidents.
                </p>
                <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
                    <Link
                        href="#example"
                        className="rounded-xl bg-(--accent) px-5 py-3 text-sm font-semibold text-(--accent-foreground) transition hover:opacity-90"
                    >
                        {CTA_LABELS.inspectSampleHotspot}
                    </Link>
                    <Link
                        href="/marketing/pricing"
                        className="rounded-xl border border-(--card-stroke) bg-(--card-70) px-5 py-3 text-sm font-medium transition hover:border-foreground/30"
                    >
                        {CTA_LABELS.seePricing}
                    </Link>
                </div>
            </header>

            <div className="mx-auto max-w-6xl px-[min(6vw,1.5rem)] pb-16">
                <section
                    id="example"
                    aria-labelledby="example-title"
                    className="scroll-mt-6 rounded-3xl border border-(--card-stroke) bg-(--card-80) p-[min(6vw,2.5rem)]"
                >
                    <p className="text-xs uppercase tracking-[0.15em] text-(--accent-text)">
                        Sample hotspot · Synthetic data
                    </p>
                    <h2
                        id="example-title"
                        className="mt-3 font-(--font-display) text-3xl sm:text-4xl"
                    >
                        Checkout validation
                    </h2>
                    <div className="mt-7 grid grid-cols-[repeat(auto-fit,minmax(min(100%,23rem),1fr))] gap-8">
                        <div>
                            <h3 className="text-lg font-semibold">What changed?</h3>
                            <p className="mt-3 leading-relaxed text-(--ink-muted)">
                                <code className="text-foreground">adapter.ts</code> changed in 6 of
                                8 releases. PR #312 added a retry path there. PR #318 added a card
                                check in <code className="text-foreground">validation.ts</code>,
                                where six new branches appeared over two releases.
                            </p>
                            <p className="mt-4 leading-relaxed text-(--ink-muted)">
                                Payments owns the checkout service. Ask the team to review how
                                validation handles a second attempt.
                            </p>
                        </div>
                        <div>
                            <h3 className="text-lg font-semibold">12 May 2026 · UTC</h3>
                            <ol className="mt-3 divide-y divide-(--card-stroke)">
                                {[
                                    ["10:24", "PR #318 merged for ticket SHOP-42."],
                                    ["10:31", "Build 87 passed its checks."],
                                    ["10:42", "Build 87 deployed to production."],
                                    ["10:56", "Incident reported after checkout errors rose."],
                                ].map(([time, event]) => (
                                    <li
                                        key={time}
                                        className="flex flex-wrap gap-x-5 gap-y-1 py-2 text-sm"
                                    >
                                        <time className="font-semibold text-(--accent-text) tabular-nums">
                                            {time}
                                        </time>
                                        <span className="flex-1 basis-48">{event}</span>
                                    </li>
                                ))}
                            </ol>
                        </div>
                    </div>
                    <p className="mt-6 rounded-2xl border border-(--accent)/35 bg-(--accent)/10 p-[min(4vw,1.25rem)] leading-relaxed">
                        <strong>The cause remains open.</strong> The incident followed the
                        deployment by 14 minutes. Compare failed requests on builds 86 and 87 and
                        check which customers received the new checkout before attributing the
                        errors to the release.
                    </p>
                </section>
            </div>

            <section className="mx-auto max-w-7xl px-[min(6vw,1.5rem)] pb-16">
                <h2 className="text-center font-(--font-display) text-3xl sm:text-4xl">
                    Where to investigate next
                </h2>
                <div className="mt-8 grid grid-cols-[repeat(auto-fit,minmax(min(100%,21rem),1fr))] gap-5">
                    {SURFACES.map((surface) => (
                        <RoleCard key={surface.href} {...surface} />
                    ))}
                </div>
            </section>

            <div className="mx-auto max-w-7xl px-[min(6vw,1.5rem)] pb-16">
                <NoSurveillanceContract />
            </div>
            <SelfHostingSection />
        </>
    );
}
