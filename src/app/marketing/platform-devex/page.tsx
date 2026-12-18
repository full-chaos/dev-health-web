import type { Metadata } from "next";
import Link from "next/link";
import { NoSurveillanceContract } from "@/components/NoSurveillanceContract";
import { RoleCard, type RoleCardProps } from "@/components/marketing/RoleCard";
import { CTA_LABELS } from "@/lib/design/cta";
import { SelfHostingSection } from "@/components/marketing/SelfHosting";

export const metadata: Metadata = {
    title: "For Platform / DevEx — Full Chaos Dev Health",
    description: "Find systemic friction across repos, CI, reviews, and deployments.",
};

const SURFACES: RoleCardProps[] = [
    {
        label: "CI/CD + TestOps",
        title: "Did the pipeline slow down?",
        description: "Compare a slow run with earlier runs of the same job.",
        example:
            "Checkout tests took 18 minutes on Monday and 7 on Tuesday. Compare retries and queue time before changing the test suite.",
        destination: "TestOps",
        href: "/testops",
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
                <path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z" />
            </svg>
        ),
    },
    {
        label: "Review Load",
        title: "Where is review demand growing?",
        description: "Check AI-attributed review activity alongside the rest of the queue.",
        example:
            "Four of ten checkout changes waiting for review carry AI attribution. Compare their size and wait times before changing the review process.",
        destination: "Review Load",
        href: "/ai/review-load",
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
        label: "Work Graph",
        title: "Which changes belong together?",
        description: "Follow links from a work item to its pull requests.",
        example:
            "Checkout issue SHOP-42 links to pull request #318. Open the link evidence before including a second change that mentions checkout.",
        destination: "Work Graph",
        href: "/diagnose/work-graph",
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
                <circle cx="18" cy="5" r="3" />
                <circle cx="6" cy="12" r="3" />
                <circle cx="18" cy="19" r="3" />
                <line x1="8.59" x2="15.42" y1="13.51" y2="17.49" />
                <line x1="15.41" x2="8.59" y1="6.51" y2="10.49" />
            </svg>
        ),
    },
    {
        label: "Hotspots",
        title: "Which files keep changing?",
        description: "Trace frequent changes to the pull requests behind them.",
        example:
            "Seven checkout pull requests touched the same test helper this month. Inspect the edits for repeated setup work.",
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
                <path d="M12 2v20" />
                <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
            </svg>
        ),
    },
    {
        label: "Data Health",
        title: "Can we trust this week’s trend?",
        description: "Check the freshness of code and issue sources before comparing periods.",
        example:
            "The last code sync was today, but the issue sync stopped on Monday. Refresh the missing days before interpreting a drop in completed work.",
        destination: "Data Confidence",
        href: "/data-health",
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
                <ellipse cx="12" cy="5" rx="9" ry="3" />
                <path d="M3 5V19A9 3 0 0 0 21 19V5" />
                <path d="M3 12A9 3 0 0 0 21 12" />
            </svg>
        ),
    },
];

export default function PlatformDevexPage() {
    return (
        <>
            <header className="mx-auto max-w-4xl px-[min(6vw,1.5rem)] pt-12 pb-14 text-center sm:pt-16">
                <p className="text-xs uppercase tracking-[0.15em] text-(--ink-muted)">
                    For Platform / DevEx
                </p>
                <h1 className="mt-5 font-(--font-display) text-4xl leading-tight text-balance sm:text-5xl lg:text-6xl">
                    Did CI slow down, or did reviews take longer?
                </h1>
                <p className="mx-auto mt-5 max-w-2xl text-lg text-pretty text-(--ink-muted)">
                    Start with a pull request. Compare its review wait with the pipeline run, then
                    check whether recent runs are missing.
                </p>
                <div className="mt-8 flex flex-wrap justify-center gap-4 text-sm font-medium">
                    <a
                        href="#example"
                        className="rounded-full bg-(--accent) px-[min(6vw,2rem)] py-3 text-(--accent-foreground) hover:opacity-90"
                    >
                        {CTA_LABELS.traceSlowChange}
                    </a>
                    <Link
                        href="/marketing/pricing"
                        className="rounded-full border border-(--card-stroke) bg-(--card-70) px-[min(6vw,2rem)] py-3 hover:border-foreground/30"
                    >
                        {CTA_LABELS.seePricing}
                    </Link>
                </div>
            </header>

            <section
                id="example"
                aria-labelledby="checkout-title"
                tabIndex={-1}
                className="mx-auto max-w-6xl scroll-mt-6 px-[min(6vw,1.5rem)]"
            >
                <div className="rounded-3xl border border-(--card-stroke) bg-(--card-80) p-[min(5vw,2.5rem)]">
                    <p className="text-sm text-(--ink-muted)">Synthetic data · 12 May 2026 · UTC</p>
                    <h2
                        id="checkout-title"
                        className="mt-3 font-(--font-display) text-3xl sm:text-4xl"
                    >
                        The checkout team waited 28 minutes longer for review
                    </h2>
                    <p className="mt-3 text-(--ink-muted)">
                        Linear issue SHOP-42 links to GitHub pull request #318. Compare it with the
                        median of the previous ten checkout changes that ran the same workflow.
                    </p>
                    <dl className="mt-6 grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-4">
                        <div className="rounded-2xl border border-(--accent)/35 bg-(--accent)/10 p-[min(5vw,1.5rem)]">
                            <dt className="font-medium">Wait for first review</dt>
                            <dd>
                                <p className="my-2 flex flex-wrap items-baseline gap-x-3">
                                    <strong className="font-(--font-display) text-3xl text-(--accent-text)">
                                        48 min
                                    </strong>
                                    <span className="text-sm">Median 20 min</span>
                                </p>
                                <p className="text-sm text-(--ink-muted)">
                                    Review requested at 09:30. First review at 10:18.
                                </p>
                            </dd>
                        </div>
                        <div className="rounded-2xl border border-(--card-stroke) bg-(--card) p-[min(5vw,1.5rem)]">
                            <dt className="font-medium">CI run time</dt>
                            <dd>
                                <p className="my-2 flex flex-wrap items-baseline gap-x-3">
                                    <strong className="font-(--font-display) text-3xl">
                                        7 min
                                    </strong>
                                    <span className="text-sm">Median 7 min</span>
                                </p>
                                <p className="text-sm text-(--ink-muted)">
                                    GitHub Actions run 87 started when the change merged at 10:24
                                    and passed at 10:31. Build 87 deployed at 10:42.
                                </p>
                            </dd>
                        </div>
                    </dl>
                    <div className="mt-6 grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-5">
                        <div>
                            <h3 className="font-medium">Check the review queue</h3>
                            <p className="mt-2 text-sm leading-relaxed text-(--ink-muted)">
                                CI matched its usual duration. Check how many requests were waiting
                                at 09:30 before changing the pipeline.
                            </p>
                        </div>
                        <div>
                            <h3 className="font-medium">
                                Check coverage before comparing later runs
                            </h3>
                            <p className="mt-2 text-sm leading-relaxed text-(--ink-muted)">
                                CI last synced at 10:45. At 11:15 the latest 30 minutes are
                                unverified. Refresh the sync before drawing conclusions about newer
                                runs.
                            </p>
                        </div>
                    </div>
                </div>
            </section>

            <section className="mx-auto max-w-7xl px-[min(6vw,1.5rem)] py-16">
                <h2 className="mb-8 text-center font-(--font-display) text-3xl">
                    What would you check next?
                </h2>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,21rem),1fr))] gap-5">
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
