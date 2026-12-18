import type { Metadata } from "next";
import Link from "next/link";
import { DeliveryInvestigation } from "./DeliveryInvestigation";
import { CTA_LABELS } from "@/lib/design/cta";

export const metadata: Metadata = {
    title: "Context Fabric use cases — Full Chaos Dev Health",
    description:
        "See how Context Fabric helps people and agents understand project status, health, workload, investment, operational deficiencies, source trust, and the context behind engineering work.",
    openGraph: {
        title: "Context Fabric use cases — Evidence-backed engineering context",
        description:
            "Explore practical Context Fabric use cases for teams, leaders, developers, and agents.",
        type: "website",
        siteName: "Full Chaos Dev Health",
        images: [
            {
                url: "/opengraph-image.png",
                width: 1200,
                height: 630,
                alt: "Full Chaos Dev Health Context Fabric use cases",
            },
        ],
    },
};

const DECISIONS = [
    ["/marketing/vp-engineering", "VP Engineering", "What can we finish?"],
    ["/marketing/platform-devex", "Platform / DevEx", "Where did the change wait?"],
    ["/marketing/engineering-manager", "Engineering managers", "Which reviews need help?"],
    ["/marketing/cto-architecture", "CTO / Architecture", "Which changes need a closer look?"],
] as const;

const AGENT_USE_CASES = [
    {
        title: "Plan a change without starting cold",
        description:
            "Give an agent the authorized repository, task, branch or commit, related work, ownership, prior decisions, known risks, and required checks before it proposes an implementation.",
        questions: [
            "Who owns or is affected by this change?",
            "Which decisions and dependencies already govern it?",
        ],
    },
    {
        title: "Review code with the surrounding evidence",
        description:
            "Connect the change to related files, open work, earlier reviews, CI results, hotspots, incidents, and documented constraints so a review is informed by more than the diff alone.",
        questions: [
            "Which related changes or failures matter?",
            "What evidence should be verified before approval?",
        ],
    },
    {
        title: "Investigate a failure across systems",
        description:
            "Trace relevant delivery, incident, code, ownership, and prior-attempt evidence without allowing unrelated organization-wide records to masquerade as causes.",
        questions: [
            "What changed before the failure?",
            "Which evidence supports the suspected relationship?",
        ],
    },
    {
        title: "Carry context into docs, CI, and automation",
        description:
            "Let documentation and automation agents understand current contracts, source health, release constraints, and existing decisions before they update instructions or workflows.",
        questions: [
            "What constraints must this workflow preserve?",
            "Which checks and evidence paths are already required?",
        ],
    },
] as const;

export default function ContextFabricUseCasesPage() {
    return (
        <>
            <section
                id="investigation"
                aria-labelledby="case-title"
                className="mx-auto max-w-6xl px-6 pt-10 pb-20 sm:pt-16"
            >
                <p className="text-xs uppercase tracking-[0.15em] text-(--accent-text)">
                    Sample investigation · Synthetic data
                </p>
                <h1
                    id="case-title"
                    className="mt-4 font-(--font-display) text-4xl leading-tight sm:text-5xl"
                >
                    The ticket says “In Progress.” Did it ship?
                </h1>
                <p className="mt-4 max-w-2xl text-lg text-(--ink-muted)">
                    Follow the new checkout through production. Switch the rollout evidence to see
                    what you can tell customers.
                </p>
                <DeliveryInvestigation />
                <div className="mt-8 flex flex-wrap items-center gap-6 text-sm font-semibold text-(--accent-2)">
                    <Link
                        href="/auth/signup"
                        className="rounded-xl bg-(--accent-2) px-5 py-3 text-background hover:opacity-90"
                    >
                        {CTA_LABELS.getStarted}
                    </Link>
                    <Link href="/marketing/context-fabric" className="hover:underline">
                        {CTA_LABELS.openContextFabricOverview}
                    </Link>
                    <Link href="/marketing/pricing" className="hover:underline">
                        {CTA_LABELS.seePricing}
                    </Link>
                </div>
                <h2 className="mt-12 font-(--font-display) text-2xl">
                    What do you need to decide?
                </h2>
                <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {DECISIONS.map(([href, role, question]) => (
                        <Link
                            key={href}
                            href={href}
                            className="rounded-2xl border border-(--card-stroke) bg-(--card-80) p-5 hover:border-(--accent-2)"
                        >
                            <span className="block text-xs text-(--ink-muted)">{role}</span>
                            <span className="mt-2 block text-sm font-semibold text-(--accent-2)">
                                {question} <span aria-hidden="true">→</span>
                            </span>
                        </Link>
                    ))}
                </div>
            </section>

            <section className="mx-auto max-w-7xl px-6 pb-24">
                <div className="mx-auto max-w-3xl text-center">
                    <p className="text-xs uppercase tracking-[0.2em] text-(--ink-muted)">
                        For developers and agents
                    </p>
                    <h2 className="mt-4 font-(--font-display) text-3xl sm:text-4xl">
                        Bring the surrounding context to the agent before it works
                    </h2>
                    <p className="mt-5 text-base leading-relaxed text-(--ink-muted)">
                        Through ACR and MCP, compatible coding, review, documentation, CI, research,
                        and automation agents can retrieve bounded context and expand supporting
                        evidence instead of reconstructing the ecosystem from scratch.
                    </p>
                </div>

                <div className="mt-12 grid gap-5 sm:grid-cols-2">
                    {AGENT_USE_CASES.map((useCase) => (
                        <article
                            key={useCase.title}
                            className="rounded-[2rem] border border-(--card-stroke) bg-(--card-80) p-7 sm:p-8"
                        >
                            <h3 className="font-(--font-display) text-2xl">{useCase.title}</h3>
                            <p className="mt-4 text-sm leading-relaxed text-(--ink-muted)">
                                {useCase.description}
                            </p>
                            <ul className="mt-6 space-y-3">
                                {useCase.questions.map((question) => (
                                    <li key={question} className="flex gap-3 text-sm">
                                        <span className="mt-2 size-1.5 shrink-0 rounded-full bg-(--accent)" />
                                        <span>{question}</span>
                                    </li>
                                ))}
                            </ul>
                        </article>
                    ))}
                </div>
            </section>

            <section className="mx-auto max-w-7xl px-6 pb-24">
                <div className="grid gap-8 rounded-[2rem] border border-(--card-stroke) bg-(--card-80) p-7 sm:p-10 lg:grid-cols-[0.85fr_1.15fr] lg:items-center">
                    <div>
                        <p className="text-xs uppercase tracking-[0.2em] text-(--accent-text)">
                            Evidence-backed by design
                        </p>
                        <h2 className="mt-4 font-(--font-display) text-3xl sm:text-4xl">
                            Useful context preserves its limits.
                        </h2>
                        <p className="mt-5 text-sm leading-relaxed text-(--ink-muted)">
                            Context Fabric does not turn a missing denominator into a workload
                            claim, one bad week into a team judgment, semantic similarity into a
                            relationship, or incomplete source coverage into certainty.
                        </p>
                    </div>
                    <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,max(15rem,45%)),1fr))] gap-3">
                        {[
                            "Named subjects stay bound to exact authorized relationships.",
                            "Observed facts, inferred pressure, and recommendations remain distinct.",
                            "Missing, stale, unavailable, and not-applicable sources remain distinct.",
                            "No person-level productivity, health, commitment, or workload ranking.",
                        ].map((point) => (
                            <li
                                key={point}
                                className="rounded-2xl border border-(--card-stroke) bg-(--card) p-5 text-sm leading-relaxed text-(--ink-muted)"
                            >
                                {point}
                            </li>
                        ))}
                    </ul>
                </div>
            </section>

            <section className="mx-auto max-w-7xl px-6 pb-24">
                <div className="rounded-[2rem] border border-(--card-stroke) bg-(--card-80) p-8 text-center sm:p-12">
                    <h2 className="font-(--font-display) text-3xl sm:text-4xl">
                        Give the next agent the whole relevant context.
                    </h2>
                    <p className="mx-auto mt-4 max-w-2xl text-sm leading-relaxed text-(--ink-muted)">
                        Connect a compatible agent through the ACR MCP sidecar.
                    </p>
                    <div className="mt-8 flex flex-wrap justify-center gap-4">
                        <Link
                            href="/auth/signup"
                            className="rounded-full bg-(--accent) px-8 py-3 text-sm font-medium text-white transition hover:opacity-90"
                        >
                            {CTA_LABELS.getStarted}
                        </Link>
                        <a
                            href="https://github.com/full-chaos/context-fabric-agents"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="rounded-full border border-(--card-stroke) bg-(--card-70) px-8 py-3 text-sm font-medium transition hover:border-foreground/30"
                        >
                            {CTA_LABELS.configureAcrAndMcp}
                        </a>
                    </div>
                </div>
            </section>
        </>
    );
}
