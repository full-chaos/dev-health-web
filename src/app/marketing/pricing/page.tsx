import { marketingMetadata } from "@/lib/marketing-metadata";
import Link from "next/link";
import { TRIAL_CHECKOUT, withTrial } from "@/lib/onboarding/routing";
import { getBackendUrl } from "@/lib/origin";
import { auth } from "@/lib/auth";
import { getSubscription } from "@/lib/billing/actions";
import { LicenseLink, SELF_HOSTING_GUIDE_URL } from "@/components/marketing/SelfHosting";
import { CTA_LABELS } from "@/lib/design/cta";

export const metadata = marketingMetadata("/marketing/pricing");

// The catalog has amounts and intervals but no verified billing unit.
// Only signed-in Team actions need to know whether the plan exists.
async function hasActiveTeamOffer(): Promise<boolean> {
    try {
        const baseUrl = getBackendUrl();
        const response = await fetch(`${baseUrl}/api/v1/billing/plans`, {
            signal: AbortSignal.timeout(5_000),
            next: { revalidate: 300 },
        });

        if (!response.ok) return false;
        const plans: unknown = await response.json();
        return (
            Array.isArray(plans) &&
            plans.some(
                (plan) =>
                    plan?.key === "team" &&
                    plan.is_active === true &&
                    Array.isArray(plan.prices) &&
                    plan.prices.some(
                        (price: { is_active?: boolean } | null) => price?.is_active === true,
                    ),
            )
        );
    } catch {
        return false;
    }
}

// ---------------------------------------------------------------------------
// Public comparison
// ---------------------------------------------------------------------------

const CHECK = (
    <svg
        xmlns="http://www.w3.org/2000/svg"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="text-(--accent-text)"
    >
        <path d="M20 6 9 17l-5-5" />
    </svg>
);

const DASH = (
    <span className="text-(--ink-muted)" aria-hidden="true" title="Not included">
        —
    </span>
);

// Standard feature thresholds mirror ops/internal/api/licensing/registry.go.
// An organization's configured access can differ. A price cannot establish a limit.
const TIERS = [
    {
        name: "Community",
        description: "Run Dev Health on your infrastructure and explore your first dataset.",
        features: ["Git sync", "Work item sync", "Basic analytics"],
        action: { label: CTA_LABELS.selfHostingGuide, href: SELF_HOSTING_GUIDE_URL },
    },
    {
        name: "Team",
        description:
            "Follow delivery across tools and use past throughput to plan your next release.",
        features: [
            "GitHub, GitLab, Jira and Linear integrations",
            "Investment View",
            "Diagnostic charts",
            "Completion forecast",
        ],
        action: { label: CTA_LABELS.tryHostedTeam, href: withTrial("/auth/signup", true) },
    },
    {
        name: "Enterprise",
        description: "Set organization-wide sign-in, audit and data retention requirements.",
        features: ["SAML single sign-on", "Audit logs", "Custom retention"],
        action: {
            label: CTA_LABELS.contactEnterpriseSales,
            href: "mailto:support@fullchaos.studio",
        },
    },
] as const;

const comparison = TIERS.flatMap((tier, firstPlan) =>
    tier.features.map((feature) => ({ feature, firstPlan })),
);

function ComparisonCell({ value }: { value: boolean }) {
    return (
        <>
            {value ? CHECK : DASH}
            <span className="sr-only">{value ? "Included" : "Not included"}</span>
        </>
    );
}

// ---------------------------------------------------------------------------
// Page component
// ---------------------------------------------------------------------------

type TeamOffer = {
    action: { label: string; href: string } | null;
    notice: string;
};

const trialNotice =
    "Trial eligibility varies. A previous trial may mean only a paid subscription is available. Review the price and billing date before confirming.";

function activeTrialNotice(end: string | null): string {
    const time = Date.parse(end ?? "");
    if (!Number.isFinite(time))
        return "Your trial is active. Check billing for its end date and payment details.";
    const date = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(
        time,
    );
    return `Your trial ends on ${date} (UTC). Check billing for payment details.`;
}

async function teamOffer(): Promise<TeamOffer> {
    const session = await auth();
    const user = session?.user;
    if (!user) return { action: TIERS[1].action, notice: trialNotice };
    if ((!user.org_id || user.needs_onboarding) && !user.is_impersonating)
        return {
            action: { label: CTA_LABELS.tryHostedTeam, href: withTrial("/auth/onboard", true) },
            notice: trialNotice,
        };
    if (
        user.is_impersonating ||
        !(user.is_superuser || user.role === "owner" || user.role === "admin")
    ) {
        return {
            action: null,
            notice: "Ask your organization administrator about billing and trial eligibility.",
        };
    }

    const manage = { label: CTA_LABELS.manageSubscription, href: "/org/admin/settings" };
    const subscription = await getSubscription();
    if (subscription.error || subscription.data === undefined) {
        return {
            action: manage,
            notice: "We could not check your subscription. Review billing in your organization settings.",
        };
    }
    if (subscription.data) {
        return {
            action: manage,
            notice:
                subscription.data.status === "trialing"
                    ? activeTrialNotice(subscription.data.trial_end)
                    : "Review your subscription and available options in organization settings.",
        };
    }
    if (!(await hasActiveTeamOffer())) {
        return {
            action: manage,
            notice: "We cannot verify trial availability. Check billing in your organization settings.",
        };
    }
    return {
        action: { label: CTA_LABELS.tryHostedTeam, href: TRIAL_CHECKOUT },
        notice: trialNotice,
    };
}

export default async function PricingPage() {
    const team = await teamOffer();
    const displayTiers = TIERS.map((tier) => ({
        ...tier,
        highlighted: tier.name === "Team",
        action: tier.name === "Team" ? team.action : tier.action,
    }));

    return (
        <>
            {/* Header */}
            <section className="mx-auto max-w-7xl px-6 pb-16 pt-16 sm:pt-24">
                <div className="mx-auto max-w-3xl text-center">
                    <p className="text-xs uppercase tracking-[0.15em] text-(--ink-muted)">
                        Pricing
                    </p>
                    <h1 className="mt-6 font-(--font-display) text-4xl leading-tight sm:text-5xl">
                        Choose a plan
                    </h1>
                    <p className="mx-auto mt-6 max-w-2xl text-lg text-(--ink-muted)">
                        Compare the standard features for self-hosted Community, hosted Team and
                        Enterprise.
                    </p>
                </div>
            </section>

            <nav
                aria-label="Jump to a plan"
                className="mx-auto mb-8 flex max-w-7xl flex-wrap justify-center gap-2 px-6 lg:hidden"
            >
                {displayTiers.map(({ name }) => (
                    <a
                        key={name}
                        href={`#plan-${name.toLowerCase()}`}
                        className="rounded-full border border-(--card-stroke) px-3 py-3 text-sm font-medium text-(--accent-text) hover:underline focus-visible:outline-2"
                    >
                        {name}
                    </a>
                ))}
            </nav>

            {/* Tier Cards */}
            <section className="mx-auto max-w-7xl px-6 pb-24">
                <div className="grid gap-5 lg:grid-cols-3">
                    {displayTiers.map((tier) => (
                        <article
                            key={tier.name}
                            aria-label={tier.name}
                            className={`flex min-w-0 flex-col rounded-3xl border p-6 transition ${
                                tier.highlighted
                                    ? "border-(--accent) bg-(--card-80)"
                                    : "border-(--card-stroke) bg-(--card-80)"
                            }`}
                        >
                            <h2
                                id={`plan-${tier.name.toLowerCase()}`}
                                tabIndex={-1}
                                className="scroll-mt-16 text-xs uppercase tracking-[0.15em] text-(--ink-muted)"
                            >
                                {tier.name}
                            </h2>

                            {tier.name === "Community" ? (
                                <div className="mt-4">
                                    <p className="font-(--font-display) text-2xl font-semibold">
                                        Self-hosted
                                    </p>
                                    <LicenseLink />
                                </div>
                            ) : tier.name === "Enterprise" ? (
                                <p className="mt-4 font-(--font-display) text-2xl font-semibold">
                                    Custom pricing
                                </p>
                            ) : (
                                <a
                                    href="mailto:support@fullchaos.studio"
                                    className="mt-4 inline-block font-(--font-display) text-2xl font-semibold text-(--accent-text) underline decoration-1 underline-offset-4"
                                >
                                    {CTA_LABELS.contactForPricing}
                                </a>
                            )}

                            <p className="mt-4 text-sm leading-relaxed text-(--ink-muted)">
                                {tier.description}
                            </p>

                            <p className="mt-6 text-sm font-semibold">
                                {tier.name === "Community"
                                    ? "Core features"
                                    : tier.name === "Team"
                                      ? "Everything in Community, plus"
                                      : "Everything in Team, plus"}
                            </p>
                            <ul className="mt-3 mb-5 space-y-2 text-sm">
                                {tier.features.map((feature) => (
                                    <li key={feature} className="flex items-center gap-2">
                                        <span className="shrink-0">{CHECK}</span>
                                        {feature}
                                    </li>
                                ))}
                            </ul>
                            <div className="mt-auto">
                                {tier.name === "Team" && (
                                    <p className="mb-4 text-sm leading-relaxed text-(--ink-muted)">
                                        {team.notice}
                                    </p>
                                )}
                                {tier.action && (
                                    <Link
                                        prefetch={false}
                                        href={tier.action.href}
                                        className={`block rounded-full px-3 py-3 text-center text-sm font-medium transition ${
                                            tier.highlighted
                                                ? "bg-(--accent) text-(--accent-foreground) hover:opacity-90"
                                                : "border border-(--card-stroke) bg-(--card-70) hover:border-foreground/30"
                                        }`}
                                    >
                                        {tier.action.label}
                                    </Link>
                                )}
                            </div>
                        </article>
                    ))}
                </div>
            </section>

            {/* Comparison Table */}
            <section className="mx-auto max-w-7xl px-2 pb-24 sm:px-6">
                <div className="rounded-3xl border border-(--card-stroke) bg-(--card-80) p-4 sm:p-12">
                    <p className="text-xs uppercase tracking-[0.15em] text-(--ink-muted)">
                        Compare plans
                    </p>
                    <h2
                        id="comparison-title"
                        className="mt-4 font-(--font-display) text-3xl sm:text-4xl"
                    >
                        Standard plan features
                    </h2>

                    <p className="mt-4 max-w-3xl text-sm leading-relaxed text-(--ink-muted)">
                        Your agreement can change feature access, repository limits, data history
                        and support. User accounts provide sign-in access. Contributors are people
                        represented in your engineering data. Confirm the billing unit and terms
                        with sales.
                    </p>
                    <p id="comparison-hint" className="mt-3 text-sm text-(--ink-muted) md:hidden">
                        Scroll sideways to compare all plans.
                    </p>
                    <div
                        role="region"
                        aria-labelledby="comparison-title"
                        aria-describedby="comparison-hint"
                        tabIndex={0}
                        className="@container relative mt-6 max-h-[75dvh] overflow-auto wrap-normal focus-visible:outline-2"
                    >
                        <table aria-labelledby="comparison-title" className="w-full text-sm">
                            <thead className="sticky top-0 z-10 bg-(--card)">
                                <tr className="border-b border-(--card-stroke)">
                                    <th
                                        scope="col"
                                        className="@min-[14rem]:sticky left-0 bg-(--card) py-4 pr-4 text-left text-xs uppercase tracking-[0.15em] text-(--ink-muted)"
                                    >
                                        Feature
                                    </th>
                                    {displayTiers.map(({ name, highlighted }) => (
                                        <th
                                            key={name}
                                            scope="col"
                                            className={`px-3 py-4 text-center text-xs uppercase tracking-[0.15em] ${highlighted ? "text-(--accent-text)" : "text-(--ink-muted)"}`}
                                        >
                                            {name}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {comparison.map((row) => (
                                    <tr
                                        key={row.feature}
                                        className="border-b border-(--card-stroke)/50"
                                    >
                                        <th
                                            scope="row"
                                            className="@min-[14rem]:sticky left-0 bg-(--card) py-4 pr-4 text-left text-sm font-normal"
                                        >
                                            {row.feature}
                                        </th>
                                        {displayTiers.map((tier, index) => (
                                            <td key={tier.name} className="px-4 py-4 text-center">
                                                <span className="inline-flex justify-center">
                                                    <ComparisonCell
                                                        value={index >= row.firstPlan}
                                                    />
                                                </span>
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </section>

            {/* CTA */}
            <section className="mx-auto max-w-7xl px-6 pb-24">
                <div className="rounded-3xl border border-(--card-stroke) bg-(--card-80) p-8 text-center sm:p-12">
                    <h2 className="font-(--font-display) text-3xl sm:text-4xl">
                        Ready to put engineering intelligence to work?
                    </h2>
                    <p className="mx-auto mt-4 max-w-xl text-sm text-(--ink-muted)">
                        Check the Community license before deploying on your infrastructure, or
                        contact us to discuss hosted options.
                    </p>
                    <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
                        <a
                            href={SELF_HOSTING_GUIDE_URL}
                            className="rounded-full bg-(--accent) px-8 py-3 text-sm font-medium text-white transition hover:opacity-90"
                        >
                            {CTA_LABELS.selfHostingGuide}
                        </a>
                        <a
                            href="mailto:support@fullchaos.studio"
                            className="rounded-full border border-(--card-stroke) bg-(--card-70) px-8 py-3 text-sm font-medium transition hover:border-foreground/30"
                        >
                            {CTA_LABELS.talkToSales}
                        </a>
                    </div>
                </div>
            </section>
        </>
    );
}
