import type { Metadata } from "next";
import Link from "next/link";
import { AgentSetup } from "./AgentSetup";
import { CTA_LABELS } from "@/lib/design/cta";

export const metadata: Metadata = {
    title: "Context Fabric — Full Chaos Dev Health",
    description:
        "Give people and agents evidence-backed context about the work, systems, relationships, decisions, and conditions across an engineering organization.",
    openGraph: {
        title: "Context Fabric — Give people and agents the context behind the work",
        description:
            "Connect engineering evidence so people and agents can understand who, what, why, and how before they decide or act.",
        type: "website",
        siteName: "Full Chaos Dev Health",
        images: [
            {
                url: "/opengraph-image.png",
                width: 1200,
                height: 630,
                alt: "Full Chaos Dev Health Context Fabric",
            },
        ],
    },
};

const CHECKOUT_EVIDENCE = [
    ["09:15", "Issue SHOP-42", "In Progress"],
    ["10:24", "Pull request #318", "Merged · Linked to SHOP-42"],
    ["10:42", "Build 87", "Deployed to production"],
] as const;

const CONTEXT_DIMENSIONS = [
    {
        title: "Who",
        eyebrow: "Connected scope",
        description:
            "The teams, owners, reviewers, repositories, services, projects, and stakeholders that are related, responsible, or affected.",
    },
    {
        title: "What",
        eyebrow: "Observed state",
        description:
            "The work, changes, delivery state, incidents, metrics, investment mix, and source coverage that describe current reality.",
    },
    {
        title: "Why",
        eyebrow: "Relationships and causes",
        description:
            "The decisions, dependencies, prior attempts, failures, constraints, and sustained pressures behind the current state.",
    },
    {
        title: "How",
        eyebrow: "Ways of working",
        description:
            "The architecture, workflows, required checks, evidence paths, operating boundaries, and next actions that shape the work.",
    },
] as const;

const USE_CASE_TEASERS = [
    "Project and portfolio readiness",
    "Project health",
    "Team health and sustained pressure",
    "Workload and review demand",
    "Investment balance",
    "Operational deficiencies",
    "Observed change and source trust",
    "Agent planning and investigation",
] as const;

const AGENT_QUESTIONS = [
    "Who owns or is affected by this change?",
    "What decisions and dependencies already govern it?",
    "Which related code, reviews, incidents, or failures matter?",
    "What constraints, evidence, risks, and checks should shape the plan?",
] as const;

const TRUST_POINTS = [
    "Observed facts stay separate from inferences and recommendations.",
    "Missing, stale, or unavailable sources are disclosed—not represented as zero.",
    "Conflicting systems remain visible instead of being silently overwritten.",
    "Every answer stays bounded by authorized scope, relationships, and evidence.",
] as const;

function QuestionList({ questions }: Readonly<{ questions: readonly string[] }>) {
    return (
        <ul className="mt-7 space-y-3">
            {questions.map((question) => (
                <li key={question} className="flex gap-3 text-sm">
                    <span className="mt-2 size-1.5 shrink-0 rounded-full bg-(--accent)" />
                    <span>{question}</span>
                </li>
            ))}
        </ul>
    );
}

export default function ContextFabricMarketingPage() {
    return (
        <>
            <section className="mx-auto grid max-w-7xl gap-12 px-6 pb-20 pt-16 sm:pt-24 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)] lg:items-center">
                <div>
                    <p className="text-xs uppercase tracking-[0.2em] text-(--accent-text)">
                        Context Fabric
                    </p>
                    <h1 className="mt-6 max-w-4xl font-(--font-display) text-4xl leading-tight sm:text-5xl lg:text-6xl">
                        What changed after the ticket was filed?
                    </h1>
                    <p className="mt-6 max-w-2xl text-lg leading-relaxed text-(--ink-muted)">
                        Context Fabric connects tickets with pull requests and deployments. Follow a
                        checkout change from an open issue to production, then check who can use it.
                    </p>
                    <div className="mt-10 flex flex-wrap gap-4">
                        <Link
                            href="/marketing/context-fabric/use-cases#investigation"
                            className="rounded-full bg-(--accent) px-8 py-3 text-sm font-medium text-white transition hover:opacity-90"
                        >
                            {CTA_LABELS.seeContextFabricInAction}
                        </Link>
                        <Link
                            href="/auth/signup"
                            className="rounded-full border border-(--card-stroke) bg-(--card-70) px-8 py-3 text-sm font-medium transition hover:border-foreground/30"
                        >
                            {CTA_LABELS.getStarted}
                        </Link>
                    </div>
                </div>

                <section
                    aria-labelledby="checkout-preview"
                    className="min-w-0 rounded-[2rem] border border-(--card-stroke) bg-(--card-80) p-5 sm:p-7"
                >
                    <h2 id="checkout-preview" className="font-(--font-display) text-2xl">
                        Checkout · Synthetic data
                    </h2>
                    <p className="mt-2 text-sm text-(--ink-muted)">12 May 2026 · All times UTC</p>
                    <ol className="mt-4 divide-y divide-(--card-stroke)">
                        {CHECKOUT_EVIDENCE.map(([time, record, detail]) => (
                            <li
                                key={record}
                                className="flex flex-wrap items-baseline gap-x-5 gap-y-1 py-3"
                            >
                                <time className="text-sm tabular-nums text-(--ink-muted)">
                                    {time}
                                </time>
                                <div className="min-w-0 flex-1 basis-36">
                                    <p className="font-semibold">{record}</p>
                                    <p className="text-sm text-(--ink-muted)">{detail}</p>
                                </div>
                            </li>
                        ))}
                    </ol>
                    <p className="mt-3 rounded-2xl border border-(--accent)/40 bg-(--accent)/10 p-4 text-sm leading-relaxed">
                        <strong className="block text-(--accent-text)">
                            Rollout record missing?
                        </strong>
                        Deployment alone cannot tell you who has access. Compare the two rollout
                        scenarios in the sample.
                    </p>
                </section>
            </section>

            <section className="mx-auto max-w-7xl px-6 pb-24">
                <div className="mx-auto max-w-3xl text-center">
                    <p className="text-xs uppercase tracking-[0.2em] text-(--ink-muted)">
                        Connected understanding
                    </p>
                    <h2 className="mt-4 font-(--font-display) text-3xl sm:text-4xl">
                        Understand the engineering ecosystem around the work
                    </h2>
                    <p className="mt-5 text-base leading-relaxed text-(--ink-muted)">
                        Planning systems, repositories, reviews, delivery pipelines, incidents,
                        architecture, ownership, investment, dependencies, and source health each
                        describe a different part of engineering reality. Context Fabric connects
                        those authorized signals without flattening them into one status field or
                        opaque score.
                    </p>
                </div>
                <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
                    {CONTEXT_DIMENSIONS.map((dimension) => (
                        <article
                            key={dimension.title}
                            className="rounded-3xl border border-(--card-stroke) bg-(--card-80) p-6"
                        >
                            <p className="text-xs uppercase tracking-[0.16em] text-(--accent-text)">
                                {dimension.eyebrow}
                            </p>
                            <h3 className="mt-4 font-(--font-display) text-3xl">
                                {dimension.title}
                            </h3>
                            <p className="mt-4 text-sm leading-relaxed text-(--ink-muted)">
                                {dimension.description}
                            </p>
                        </article>
                    ))}
                </div>
            </section>

            <section className="mx-auto max-w-7xl px-6 pb-24">
                <div className="grid gap-10 rounded-[2rem] border border-(--card-stroke) bg-(--card-80) p-7 sm:p-10 lg:grid-cols-[0.85fr_1.15fr] lg:items-center">
                    <div>
                        <p className="text-xs uppercase tracking-[0.2em] text-(--accent-text)">
                            Beyond one status field
                        </p>
                        <h2 className="mt-4 font-(--font-display) text-3xl sm:text-4xl">
                            A shared context layer for everyday engineering decisions
                        </h2>
                        <p className="mt-5 text-sm leading-relaxed text-(--ink-muted)">
                            Project status is one familiar example, not the product boundary. The
                            same fabric supports questions about teams, portfolios, investment,
                            reliability, operational gaps, source trust, and the context an agent
                            needs before it changes anything.
                        </p>
                        <Link
                            href="/marketing/context-fabric/use-cases#investigation"
                            className="mt-7 inline-flex rounded-full bg-(--accent) px-6 py-2.5 text-sm font-medium text-white transition hover:opacity-90"
                        >
                            {CTA_LABELS.seeContextFabricInAction}
                        </Link>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                        {USE_CASE_TEASERS.map((useCase) => (
                            <div
                                key={useCase}
                                className="rounded-2xl border border-(--card-stroke) bg-(--card) p-5 text-sm"
                            >
                                {useCase}
                            </div>
                        ))}
                    </div>
                </div>
            </section>

            <section className="mx-auto max-w-7xl px-6 pb-24">
                <div className="mx-auto max-w-3xl text-center">
                    <p className="text-xs uppercase tracking-[0.2em] text-(--ink-muted)">
                        For agents
                    </p>
                    <h2 className="mt-4 font-(--font-display) text-3xl sm:text-4xl">
                        Give your agent the same evidence
                    </h2>
                </div>
                <div className="mt-10 mx-auto max-w-2xl">
                    <article className="rounded-[2rem] border border-(--card-stroke) bg-(--card-80) p-7 sm:p-9">
                        <h3 className="font-(--font-display) text-3xl">
                            Before you ask an agent to make a change
                        </h3>
                        <p className="mt-4 text-sm leading-relaxed text-(--ink-muted)">
                            Ask it to check the related work, recent failures and source coverage
                            first.
                        </p>
                        <QuestionList questions={AGENT_QUESTIONS} />
                        <AgentSetup />
                    </article>
                </div>
            </section>

            <section className="mx-auto max-w-7xl px-6 pb-24">
                <div className="grid gap-8 rounded-[2rem] border border-(--card-stroke) bg-(--card-80) p-7 sm:p-10 lg:grid-cols-[0.8fr_1.2fr] lg:items-center">
                    <div>
                        <p className="text-xs uppercase tracking-[0.2em] text-(--accent-text)">
                            Evidence before confidence
                        </p>
                        <h2 className="mt-4 font-(--font-display) text-3xl sm:text-4xl">
                            Context should explain what it knows—and what it does not.
                        </h2>
                        <p className="mt-5 text-sm leading-relaxed text-(--ink-muted)">
                            Context Fabric keeps scope, freshness, coverage, relationships,
                            conflicts, unavailable sources, and supporting evidence visible instead
                            of turning incomplete data into certainty.
                        </p>
                    </div>
                    <ul className="grid gap-3 sm:grid-cols-2">
                        {TRUST_POINTS.map((point) => (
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
                        Try a delivery investigation
                    </h2>
                    <p className="mx-auto mt-4 max-w-2xl text-sm leading-relaxed text-(--ink-muted)">
                        Check the records in the public example before connecting your own tools.
                    </p>
                    <div className="mt-8 flex flex-wrap justify-center gap-4">
                        <Link
                            href="/marketing/context-fabric/use-cases"
                            className="rounded-full bg-(--accent) px-8 py-3 text-sm font-medium text-white transition hover:opacity-90"
                        >
                            {CTA_LABELS.exploreContextFabricUseCases}
                        </Link>
                        <Link
                            href="/auth/signup"
                            className="rounded-full border border-(--card-stroke) bg-(--card-70) px-8 py-3 text-sm font-medium transition hover:border-foreground/30"
                        >
                            {CTA_LABELS.getStarted}
                        </Link>
                    </div>
                </div>
            </section>
        </>
    );
}
