import type { Metadata } from "next";
import Link from "next/link";
import { NoSurveillanceContract } from "@/components/NoSurveillanceContract";
import { RoleCard, type RoleCardProps } from "@/components/marketing/RoleCard";
import { CTA_LABELS } from "@/lib/design/cta";
import { SelfHostingSection } from "@/components/marketing/SelfHosting";

export const metadata: Metadata = {
    title: "For Engineering Managers — Full Chaos Dev Health",
    description: "Coach teams with evidence, not rankings.",
};

const SURFACES: RoleCardProps[] = [
    {
        label: "Team Flow",
        title: "How long does work take?",
        description: "Compare the team’s cycle time and throughput over similar periods.",
        example:
            "Checkout shipped eight items in each of the last two weeks. Median cycle time rose from two days to four. Ask where work waited.",
        destination: "Flow",
        href: "/team-flow",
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
                <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
            </svg>
        ),
    },
    {
        label: "WIP & Review",
        title: "Which reviews need help?",
        description: "Look for older requests before the team starts more work.",
        example:
            "Three checkout requests have waited at least two days for a first review. Try a review rotation and check the queue again next week.",
        destination: "Bottlenecks",
        href: "/bottleneck",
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
                <path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z" />
                <path d="M12 6v6l4 2" />
            </svg>
        ),
    },
    {
        label: "Reflection",
        title: "Reflect on a week of work",
        description:
            "Use single-person views for reflection or coaching when your workspace permissions allow it.",
        example:
            "I switched between four projects on Tuesday. Which handoffs could I group together to protect time for checkout work?",
        destination: "People",
        href: "/people",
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
                <circle cx="12" cy="12" r="10" />
                <path d="M12 16v-4" />
                <path d="M12 8h.01" />
            </svg>
        ),
    },
    {
        label: "Sustainability",
        title: "Discuss after-hours work",
        description: "Use changes in working patterns to start a conversation with the team.",
        example:
            "Checkout had more weekend activity during a release. Ask about on-call coverage and planned release windows before drawing conclusions.",
        destination: "Cognitive Load",
        href: "/cognitive-load",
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
                <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
            </svg>
        ),
    },
    {
        label: "Recommendations",
        title: "Choose a small experiment",
        description: "Inspect the evidence for a suggested improvement and agree on a follow-up.",
        example:
            "Checkout review wait rose for two weeks. Try a review rotation for a week and compare wait times at the next retrospective.",
        destination: "Opportunities",
        href: "/opportunities",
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
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
                <polyline points="10 9 9 9 8 9" />
            </svg>
        ),
    },
];

const waitingReviews = [
    { title: "Retry failed payments", wait: "3 days" },
    { title: "Validate shipping addresses", wait: "2 days" },
    { title: "Update order confirmations", wait: "2 days" },
];

export default function EngineeringManagerPage() {
    return (
        <>
            {/* Hero */}
            <section className="mx-auto max-w-7xl px-4 pb-14 pt-12 sm:px-6 sm:pt-20">
                <div className="mx-auto max-w-3xl text-center">
                    <p className="text-xs uppercase tracking-[0.15em] text-(--ink-muted)">
                        For Engineering Managers
                    </p>
                    <h1 className="mt-6 font-(--font-display) text-4xl leading-tight sm:text-5xl lg:text-6xl">
                        Which reviews need a{" "}
                        <span className="text-(--accent-text)">second pair of eyes?</span>
                    </h1>
                    <p className="mx-auto mt-6 max-w-2xl text-lg text-(--ink-muted)">
                        Look for work waiting longer than usual. Ask the team about review coverage
                        and try a rotation. Check the queue again next week.
                    </p>
                    <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
                        <a
                            href="#example"
                            className="rounded-full bg-(--accent) px-5 py-3 text-center text-sm font-semibold text-(--accent-foreground) transition hover:opacity-90"
                        >
                            {CTA_LABELS.walkThroughTeamReview}
                        </a>
                        <Link
                            href="/marketing/pricing"
                            className="rounded-full border border-(--card-stroke) bg-(--card-70) px-8 py-3 text-sm font-medium transition hover:border-foreground/30"
                        >
                            {CTA_LABELS.seePricing}
                        </Link>
                    </div>
                </div>
            </section>

            <section
                id="example"
                aria-labelledby="queue-heading"
                tabIndex={-1}
                className="mx-auto max-w-6xl scroll-mt-6 px-4 pb-16 sm:px-6"
            >
                <div className="grid gap-6 rounded-3xl border border-(--card-stroke) bg-(--card-80) p-5 sm:p-8 lg:grid-cols-2 lg:gap-10">
                    <div>
                        <p className="text-sm font-medium text-(--accent-text)">
                            Team review · Synthetic data
                        </p>
                        <h2 id="queue-heading" className="mt-3 font-(--font-display) text-3xl">
                            Checkout review queue
                        </h2>
                        <p className="mt-3 text-sm leading-relaxed text-(--ink-muted)">
                            Last Friday, one pull request had waited at least two days for a first
                            review. This Friday, three have.
                        </p>
                        <ul className="mt-5 divide-y divide-(--card-stroke) border-y border-(--card-stroke)">
                            {waitingReviews.map(({ title, wait }) => (
                                <li
                                    key={title}
                                    className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                                >
                                    <span>{title}</span>
                                    <span className="font-semibold tabular-nums text-(--accent-text)">
                                        {wait}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    </div>
                    <div className="rounded-2xl bg-(--accent)/10 p-5 sm:p-6">
                        <h3 className="font-(--font-display) text-xl">Opportunities</h3>
                        <p className="mt-3 text-sm leading-relaxed">
                            Check the review requests with the team. Are they ready for review, or
                            is someone waiting for more information?
                        </p>
                        <p className="mt-3 text-sm leading-relaxed">
                            If coverage is thin, try a review rotation for one week. Start each day
                            with the oldest ready request.
                        </p>
                        <p className="mt-4 border-t border-(--card-stroke) pt-4 text-sm leading-relaxed">
                            <strong>Next Friday</strong>, count requests still waiting two days or
                            more. Compare the number of new requests too, so a quieter week doesn’t
                            look like a faster review process.
                        </p>
                    </div>
                </div>
            </section>

            <section id="surfaces" className="mx-auto max-w-7xl px-4 pb-16 sm:px-6">
                <div className="text-center">
                    <h2 className="font-(--font-display) text-3xl sm:text-4xl">
                        Questions for your next team review
                    </h2>
                </div>

                <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                    {SURFACES.map((surface) => (
                        <RoleCard key={surface.href} {...surface} />
                    ))}
                </div>
            </section>

            <div className="mx-auto max-w-7xl px-4 pb-16 sm:px-6">
                <NoSurveillanceContract />
            </div>

            {/* Final CTA */}
            <SelfHostingSection />
        </>
    );
}
