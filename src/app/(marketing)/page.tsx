import { PublicAction } from "@/components/marketing/PublicAction";
import { EvidenceFact, EvidenceFactList } from "@/components/evidence/EvidenceFacts";
import Link from "next/link";
import { CTA_LABELS } from "@/lib/design/cta";

const INVESTIGATION = "/marketing/context-fabric/use-cases#investigation";

const FEATURES = [
    {
        label: "Investment View",
        title: "See where effort actually goes",
        description:
            "Compare the estimated work mix across Feature Delivery, Operational/Support, Maintenance/Tech Debt, Quality/Reliability and Risk/Security. Inspect the work behind each share.",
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
                <path d="M21.21 15.89A10 10 0 1 1 8 2.83" />
                <path d="M22 12A10 10 0 0 0 12 2v10z" />
            </svg>
        ),
    },
    {
        label: "Flow Metrics",
        title: "Find where work waits",
        description:
            "Compare cycle time, review wait and work in progress. Open the underlying pull requests to see which handoffs took longer.",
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
                <path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2" />
            </svg>
        ),
    },
    {
        label: "DORA Dashboard",
        title: "Check delivery and recovery",
        description:
            "Follow deployment frequency, lead time, change failure rate and recovery time when the relevant deployment and incident data is available.",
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
                <path d="m3 11 18-5v12L3 13v-2z" />
                <path d="M11.6 16.8a3 3 0 1 1-5.8-1.6" />
            </svg>
        ),
    },
    {
        label: "Diagnostic charts",
        title: "Look for changes worth investigating",
        description:
            "Compare throughput with churn, cycle time or work in progress. Check review load alongside latency to decide what to inspect next.",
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
                <rect width="18" height="18" x="3" y="3" rx="2" />
                <path d="M3 12h18" />
                <path d="M12 3v18" />
            </svg>
        ),
    },
    {
        label: "Developer Health",
        title: "Discuss workload with your team",
        description:
            "Use changes in after-hours work, weekend commits and context switching to start a conversation about workload and support.",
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
];

const STEPS = [
    {
        number: "01",
        title: "Connect your tools",
        description:
            "Choose the sources available on your plan. Link GitHub or GitLab for code and Jira or Linear for issues.",
    },
    {
        number: "02",
        title: "Check the first sync",
        description:
            "Verify which repositories and issues arrived. Check the last update and any gaps before interpreting the results.",
    },
    {
        number: "03",
        title: "Follow the daily refresh",
        description:
            "Compare changes in daily metrics with the underlying work. Follow a pull request from review to deployment and check rollout evidence separately.",
    },
];

const PERSONAS = [
    {
        role: "Individual Contributor",
        tag: "IC",
        focus: "Flow & Quality",
        description: "Reflect on review wait and interruptions in your own work.",
    },
    {
        role: "Engineering Manager",
        tag: "EM",
        focus: "Flow & Throughput",
        description:
            "Look for reviews waiting longer than usual and discuss coverage with the team.",
    },
    {
        role: "Product Manager",
        tag: "PM",
        focus: "Quality & Flow",
        description:
            "Compare planned feature work with the estimated mix of maintenance and operational support.",
    },
    {
        role: "Leadership",
        tag: "VP / CTO",
        focus: "Quality & Throughput",
        description:
            "Review delivery trends and the balance of investment across teams before changing priorities.",
    },
];

export default function MarketingPage() {
    return (
        <>
            <section className="mx-auto grid max-w-7xl items-center gap-10 px-6 py-12 sm:py-20 lg:grid-cols-[1.15fr_1fr] lg:gap-16">
                <div className="min-w-0">
                    <p className="text-xs uppercase tracking-[0.15em] text-(--ink-muted)">
                        Engineering intelligence
                    </p>
                    <h1 className="mt-5 text-balance font-(--font-display) text-4xl leading-tight sm:text-5xl lg:text-6xl">
                        Where is engineering work{" "}
                        <span className="text-(--accent-text)">getting stuck?</span>
                    </h1>
                    <p className="mt-6 max-w-xl text-lg leading-relaxed text-(--ink-muted)">
                        Trace delays from issues to pull requests and deployments. See where
                        engineering effort goes, what changed, and which evidence is missing.
                    </p>
                    <p className="mt-3 text-base">
                        Understand the system without ranking your people.
                    </p>
                    <div className="mt-8 flex flex-wrap gap-3">
                        <PublicAction
                            action="sample"
                            href={INVESTIGATION}
                            className="rounded-full bg-(--accent) px-6 py-3 text-center text-sm font-semibold text-(--accent-foreground) transition hover:opacity-90"
                        >
                            {CTA_LABELS.seeSampleInvestigation}
                        </PublicAction>
                        <Link
                            href="/marketing/pricing"
                            className="rounded-full border border-(--card-stroke) bg-(--card-70) px-6 py-3 text-center text-sm font-medium transition hover:border-foreground/30"
                        >
                            {CTA_LABELS.comparePlans}
                        </Link>
                    </div>
                </div>
                <article
                    className="@container min-w-0 rounded-3xl border border-(--card-stroke) bg-(--card-80) p-5 sm:p-8"
                    aria-labelledby="checkout-sample"
                >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold tracking-wide text-(--accent-2)">
                            Sample · Synthetic data
                        </span>
                        <span className="text-(--ink-muted)">6–12 May 2026</span>
                    </div>
                    <h2 id="checkout-sample" className="mt-6 font-(--font-display) text-2xl">
                        Checkout · Time to first review
                    </h2>
                    <div className="mt-2 mb-5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <span className="font-(--font-display) text-4xl font-semibold tabular-nums">
                            6 hours
                        </span>
                        <span className="text-sm text-(--ink-muted)">
                            median, up from 3 hours the previous week
                        </span>
                    </div>
                    <div className="border-t border-(--card-stroke) @max-xs:[&_dl>div]:flex-col @max-xs:[&_dl>div]:items-start @max-xs:[&_dd]:ml-0 @max-xs:[&_dd]:text-left">
                        <EvidenceFactList aria-label="Sample checkout evidence">
                            <EvidenceFact label="Review coverage" value="8 of 10 pull requests" />
                            <EvidenceFact label="Linear · SHOP-42" value="In Progress" />
                            <EvidenceFact
                                label="GitHub"
                                value={
                                    <PublicAction
                                        action="sample"
                                        href={INVESTIGATION}
                                        className="text-(--accent-2) underline underline-offset-4"
                                    >
                                        {CTA_LABELS.samplePullRequest}
                                    </PublicAction>
                                }
                            />
                            <EvidenceFact label="Production" value="Deployed 12 May at 10:42 UTC" />
                        </EvidenceFactList>
                    </div>
                    <p className="mt-5 border-l-2 border-(--accent) pl-4 text-sm leading-relaxed">
                        Can the pilot group use the new checkout? See how the answer changes when
                        the rollout record is missing.
                    </p>
                </article>
            </section>

            {/* Features */}
            <section id="features" className="mx-auto max-w-7xl px-6 pb-24">
                <div className="text-center">
                    <p className="text-xs uppercase tracking-[0.15em] text-(--ink-muted)">
                        Capabilities
                    </p>
                    <h2 className="mt-4 font-(--font-display) text-3xl sm:text-4xl">
                        What can you learn from the work?
                    </h2>
                    <p className="mx-auto mt-4 max-w-2xl text-sm text-(--ink-muted)">
                        Start with a team trend. Check the records behind it before deciding what to
                        change.
                    </p>
                </div>

                <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                    {FEATURES.map((feature) => (
                        <div
                            key={feature.label}
                            className="min-w-0 rounded-3xl border border-(--card-stroke) bg-(--card-80) p-6"
                        >
                            <div className="flex items-center gap-3">
                                <div className="flex size-9 items-center justify-center rounded-xl bg-(--accent)/10 text-(--accent-text)">
                                    {feature.icon}
                                </div>
                                <p className="text-label-caps uppercase tracking-[0.2em] text-(--ink-muted)">
                                    {feature.label}
                                </p>
                            </div>
                            <h3 className="mt-4 font-(--font-display) text-lg">{feature.title}</h3>
                            <p className="mt-2 text-sm leading-relaxed text-(--ink-muted)">
                                {feature.description}
                            </p>
                        </div>
                    ))}
                </div>
            </section>

            {/* How it works */}
            <section id="how-it-works" className="mx-auto max-w-7xl px-6 pb-24">
                <div className="rounded-3xl border border-(--card-stroke) bg-(--card-80) p-8 sm:p-12">
                    <p className="text-xs uppercase tracking-[0.15em] text-(--ink-muted)">
                        How it works
                    </p>
                    <h2 className="mt-4 font-(--font-display) text-3xl sm:text-4xl">
                        From the first connection to a team trend
                    </h2>

                    <div className="mt-12 grid gap-8 md:grid-cols-3">
                        {STEPS.map((step, i) => (
                            <div key={step.number} className="relative">
                                {i < STEPS.length - 1 && (
                                    <div className="absolute right-0 top-6 hidden h-px w-full translate-x-1/2 bg-(--card-stroke) md:block" />
                                )}
                                <div className="relative">
                                    {/* design-lint-disable-next-line no-orange-text -- decorative 30% alpha step numeral, not read text */}
                                    <span className="font-(--font-mono) text-3xl font-semibold text-(--accent)/30">
                                        {step.number}
                                    </span>
                                    <h3 className="mt-3 font-(--font-display) text-lg">
                                        {step.title}
                                    </h3>
                                    <p className="mt-2 text-sm leading-relaxed text-(--ink-muted)">
                                        {step.description}
                                    </p>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            </section>

            {/* Who it's for */}
            <section id="who-its-for" className="mx-auto max-w-7xl px-6 pb-24">
                <div className="text-center">
                    <p className="text-xs uppercase tracking-[0.15em] text-(--ink-muted)">
                        In the product
                    </p>
                    <h2 className="mt-4 font-(--font-display) text-3xl sm:text-4xl">
                        One platform, four perspectives
                    </h2>
                    <p className="mx-auto mt-4 max-w-2xl text-sm text-(--ink-muted)">
                        Home adapts to your role. These four perspectives change which signals you
                        see first.
                    </p>
                </div>

                <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
                    {PERSONAS.map((persona) => (
                        <div
                            key={persona.tag}
                            className="min-w-0 rounded-3xl border border-(--card-stroke) bg-(--card-80) p-6"
                        >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="rounded-full bg-(--accent)/10 px-3 py-1 text-label-caps font-semibold uppercase tracking-[0.2em] text-(--accent-text)">
                                    {persona.tag}
                                </span>
                                <span className="text-right text-label-caps uppercase tracking-[0.2em] text-(--accent-2)">
                                    {persona.focus}
                                </span>
                            </div>
                            <h3 className="mt-4 font-(--font-display) text-lg">{persona.role}</h3>
                            <p className="mt-2 text-sm leading-relaxed text-(--ink-muted)">
                                {persona.description}
                            </p>
                        </div>
                    ))}
                </div>
            </section>

            <section className="mx-auto max-w-7xl px-6 pb-24">
                <div className="rounded-3xl border border-(--card-stroke) bg-(--card-80) p-6 text-center sm:p-12">
                    <h2 className="font-(--font-display) text-3xl sm:text-4xl">
                        What do you need to decide?
                    </h2>
                    <p className="mx-auto mt-4 max-w-xl text-sm text-(--ink-muted)">
                        Explore a forecast, trace a slow change, review the team queue or inspect a
                        code hotspot.
                    </p>
                    <div className="mt-8 flex flex-wrap justify-center gap-4">
                        <Link
                            href="/marketing"
                            className="rounded-full bg-(--accent) px-6 py-3 text-sm font-semibold text-(--accent-foreground) hover:opacity-90"
                        >
                            {CTA_LABELS.exploreSolutions}
                        </Link>
                        <Link
                            href="/marketing/pricing"
                            className="rounded-full border border-(--card-stroke) bg-(--card-70) px-6 py-3 text-sm font-medium hover:border-foreground/30"
                        >
                            {CTA_LABELS.seePricing}
                        </Link>
                    </div>
                </div>
            </section>
        </>
    );
}
