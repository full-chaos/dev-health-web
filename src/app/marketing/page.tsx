import type { Metadata } from "next";
import Link from "next/link";
import { CTA_LABELS } from "@/lib/design/cta";

const description =
    "Plan around team capacity, compare CI and review times, share review work and assess risky changes. Follow a sample release from ticket to rollout.";
const preview = {
    title: "What do you need to decide? | Full Chaos Dev Health",
    description,
    images: ["/opengraph-image.png"],
};

export const metadata: Metadata = {
    title: "Engineering decisions",
    description,
    openGraph: {
        ...preview,
        type: "website",
        url: "/marketing",
        siteName: "Full Chaos Dev Health",
    },
    twitter: { ...preview, card: "summary_large_image" },
};

const decisions = [
    {
        href: "/marketing/vp-engineering",
        role: "VP Engineering",
        question: "What can we finish with the capacity we have?",
        detail: "Compare the remaining backlog with how much the team usually finishes before you commit to a date.",
        action: CTA_LABELS.exploreDeliveryCapacity,
    },
    {
        href: "/marketing/platform-devex",
        role: "Platform / DevEx",
        question: "Did CI slow down, or did reviews take longer?",
        detail: "Check when the data last synced. Compare time spent waiting for review with time spent running builds.",
        action: CTA_LABELS.compareReviewAndCi,
    },
    {
        href: "/marketing/engineering-manager",
        role: "Engineering managers",
        question: "Which reviews need a second pair of eyes?",
        detail: "Look through waiting pull requests with the team. Try a review rotation and check the queue again next week.",
        action: CTA_LABELS.exploreReviewQueue,
    },
    {
        href: "/marketing/cto-architecture",
        role: "CTO / Architecture",
        question: "Which changes deserve a closer review?",
        detail: "Find complex files that change often. Inspect the linked pull requests and compare their timing with incidents.",
        action: CTA_LABELS.exploreChangeRisk,
    },
];

export default function MarketingHubPage() {
    return (
        <div className="mx-auto max-w-6xl px-[min(6vw,1.5rem)] pt-10 wrap-anywhere pb-20 sm:pt-16">
            <header className="mb-10 text-center">
                <p className="text-xs uppercase tracking-[0.15em] text-(--ink-muted)">Solutions</p>
                <h1 className="mt-4 font-(--font-display) text-4xl leading-tight sm:text-5xl">
                    What do you need to decide?
                </h1>
            </header>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,23rem),1fr))] gap-5">
                {decisions.map(({ href, role, question, detail, action }) => (
                    <Link
                        key={href}
                        href={href}
                        className="group flex flex-col rounded-3xl border border-(--card-stroke) bg-(--card-80) p-[min(6vw,1.5rem)] transition-colors hover:border-(--accent)/50 sm:p-8"
                    >
                        <h2 className="font-(--font-display) text-2xl leading-tight group-hover:text-(--accent-text)">
                            {question}
                        </h2>
                        <p className="mt-3 mb-6 leading-relaxed text-(--ink-muted)">{detail}</p>
                        <div className="mt-auto flex flex-wrap items-center justify-between gap-3">
                            <span className="text-sm font-semibold text-(--accent-text)">
                                {action} <span aria-hidden="true">→</span>
                            </span>
                            <span className="text-sm text-(--ink-muted)">{role}</span>
                        </div>
                    </Link>
                ))}
            </div>
            <p className="my-8 text-center text-sm text-(--ink-muted)">
                Individual views support self-reflection and coaching. We do not rank people.
            </p>
            <section className="rounded-3xl border border-(--accent)/35 bg-(--accent)/10 p-[min(6vw,1.5rem)] sm:p-8">
                <h2 className="font-(--font-display) text-3xl">
                    Did the new checkout reach customers?
                </h2>
                <p className="mt-4 max-w-2xl leading-relaxed text-(--ink-muted)">
                    A ticket can still say “In Progress” after a release. Follow the linked pull
                    request to deployment, then switch the rollout evidence on and off to see what
                    you can tell customers. The example uses synthetic data.
                </p>
                <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-4 text-sm font-semibold text-(--accent-text)">
                    <Link
                        href="/marketing/context-fabric/use-cases#investigation"
                        className="rounded-xl bg-(--accent-2) px-5 py-3 text-background hover:opacity-90"
                    >
                        {CTA_LABELS.sampleInvestigation}
                    </Link>
                    <Link href="/marketing/context-fabric" className="hover:underline">
                        {CTA_LABELS.openContextFabricOverview}
                    </Link>
                </div>
            </section>
            <div className="mt-8 flex flex-wrap justify-center gap-x-8 gap-y-4 font-semibold text-(--accent-text)">
                <a
                    href="https://github.com/full-chaos/context-fabric-agents"
                    className="hover:underline"
                >
                    {CTA_LABELS.connectAgentViaMcp}
                </a>
                <Link href="/marketing/pricing" className="hover:underline">
                    {CTA_LABELS.seePricing}
                </Link>
            </div>
        </div>
    );
}
