import type { Metadata } from "next";
import Link from "next/link";
import { RoleCard, type RoleCardProps } from "@/components/marketing/RoleCard";
import { CTA_LABELS } from "@/lib/design/cta";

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
            {/* Hero */}
            <section className="mx-auto max-w-7xl px-6 pb-20 pt-16 sm:pt-24">
                <div className="mx-auto max-w-3xl text-center">
                    <p className="text-xs uppercase tracking-[0.15em] text-(--ink-muted)">
                        For CTO / Architecture
                    </p>
                    <h1 className="mt-6 font-(--font-display) text-4xl leading-tight sm:text-5xl lg:text-6xl">
                        See where change pressure is compounding{" "}
                        <span className="text-(--accent-text)">architectural risk</span>
                    </h1>
                    <p className="mx-auto mt-6 max-w-2xl text-lg text-(--ink-muted)">
                        Align engineering effort with architectural reality. Identify systemic
                        bottlenecks, key person dependencies, and fragile codebases before they
                        compromise your delivery velocity.
                    </p>
                    <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
                        <Link
                            href="/auth/signup"
                            className="rounded-full bg-(--accent) px-8 py-3 text-sm font-medium text-white transition hover:opacity-90"
                        >
                            {CTA_LABELS.startForFree}
                        </Link>
                        <Link
                            href="/marketing/pricing"
                            className="rounded-full border border-(--card-stroke) bg-(--card-70) px-8 py-3 text-sm font-medium transition hover:border-foreground/30"
                        >
                            {CTA_LABELS.seePricing}
                        </Link>
                    </div>
                </div>
            </section>

            {/* Primary surfaces */}
            <section className="mx-auto max-w-7xl px-6 pb-24">
                <div className="text-center">
                    <p className="text-xs uppercase tracking-[0.15em] text-(--ink-muted)">
                        Primary surfaces
                    </p>
                    <h2 className="mt-4 font-(--font-display) text-3xl sm:text-4xl">
                        Insights mapped to architectural health
                    </h2>
                </div>

                <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                    {SURFACES.map((surface) => (
                        <RoleCard key={surface.href} {...surface} />
                    ))}
                </div>
            </section>

            {/* No surveillance, just signal — canonical section, identical across all buyer pages */}
            <section className="mx-auto max-w-7xl px-6 pb-24">
                <div className="rounded-3xl border border-(--card-stroke) bg-(--card-80) p-8 sm:p-12">
                    <div className="mx-auto max-w-3xl text-center">
                        <p className="text-xs uppercase tracking-[0.15em] text-(--ink-muted)">
                            Our posture
                        </p>
                        <h2 className="mt-4 font-(--font-display) text-3xl sm:text-4xl">
                            No surveillance, just signal
                        </h2>
                        <p className="mx-auto mt-4 max-w-2xl text-sm text-(--ink-muted)">
                            Engineering intelligence without per-seat surveillance pricing — or
                            per-person scoring. Every metric is a system signal, not a performance
                            rating. Every insight traces to evidence you can inspect.
                        </p>
                    </div>

                    <ul className="mx-auto mt-10 grid max-w-4xl gap-3 sm:grid-cols-2">
                        {[
                            {
                                id: "ns-no-leaderboards",
                                title: "No leaderboards",
                                body: "We do not rank people against each other. Ever.",
                            },
                            {
                                id: "ns-team-first",
                                title: "Team and repo first",
                                body: "Aggregation defaults to systems, not individuals.",
                            },
                            {
                                id: "ns-reflection-only",
                                title: "Individual views are reflection-only",
                                body: "Single-person surfaces exist for self-reflection and coaching — never peer comparison.",
                            },
                            {
                                id: "ns-trends-over-absolutes",
                                title: "Trends over absolutes",
                                body: "Direction matters more than point values. We benchmark you against your own baseline.",
                            },
                            {
                                id: "ns-evidence-over-scores",
                                title: "Evidence over scores",
                                body: "Every signal links back to the PRs, reviews, commits, and incidents behind it.",
                            },
                        ].map((pillar) => (
                            <li
                                key={pillar.id}
                                className="rounded-2xl border border-(--card-stroke) bg-(--card) p-5"
                            >
                                <p className="font-(--font-display) text-base">{pillar.title}</p>
                                <p className="mt-2 text-sm leading-relaxed text-(--ink-muted)">
                                    {pillar.body}
                                </p>
                            </li>
                        ))}
                    </ul>

                    <p className="mx-auto mt-10 max-w-2xl text-center text-xs uppercase tracking-[0.2em] text-(--accent-text)">
                        Learning, not judgment.
                    </p>
                </div>
            </section>

            {/* CTA */}
            <section className="mx-auto max-w-7xl px-6 pb-24">
                <div className="rounded-3xl border border-(--card-stroke) bg-(--card-80) p-8 text-center sm:p-12">
                    <p className="text-xs uppercase tracking-[0.15em] text-(--ink-muted)">
                        Open source
                    </p>
                    <h2 className="mt-4 font-(--font-display) text-3xl sm:text-4xl">
                        Built in the open, for everyone
                    </h2>
                    <p className="mx-auto mt-4 max-w-xl text-sm text-(--ink-muted)">
                        Full Chaos Dev Health is fully open source. Deploy it on your
                        infrastructure, audit every metric computation, and contribute to the
                        roadmap. Accessibility over extraction.
                    </p>
                    <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
                        <Link
                            href="/auth/signup"
                            className="rounded-full bg-(--accent) px-8 py-3 text-sm font-medium text-white transition hover:opacity-90"
                        >
                            {CTA_LABELS.getStartedFree}
                        </Link>
                        <Link
                            href="https://github.com/full-chaos/dev-health-ops"
                            className="rounded-full border border-(--card-stroke) bg-(--card-70) px-8 py-3 text-sm font-medium transition hover:border-foreground/30"
                        >
                            {CTA_LABELS.starOnGitHub}
                        </Link>
                    </div>
                </div>
            </section>
        </>
    );
}
