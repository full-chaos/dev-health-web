import type { Metadata } from "next";
import Link from "next/link";
import { RoleCard, type RoleCardProps } from "@/components/marketing/RoleCard";
import { NoSurveillanceContract } from "@/components/NoSurveillanceContract";
import { SampleForecast } from "./SampleForecast";
import { CTA_LABELS } from "@/lib/design/cta";
import { SelfHostingSection } from "@/components/marketing/SelfHosting";

export const metadata: Metadata = {
    title: "For VP Engineering — Full Chaos Dev Health",
    description: "Know where delivery is constrained before it becomes a miss.",
};

const SURFACES: RoleCardProps[] = [
    {
        label: "Completion Forecast",
        title: "Can the backlog fit?",
        description: "Use past throughput and remaining work to explore a completion range.",
        example:
            "With 12 items left, half of the simulations finish by 29 May. Use the later dates to discuss how much uncertainty the release can absorb.",
        destination: "Completion Forecast",
        href: "/capacity-planning",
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
                <path d="M12 6v6l4 2" />
            </svg>
        ),
    },
    {
        title: "What changed this week?",
        description:
            "Review delivery, investment and reliability together before setting priorities.",
        example:
            "The checkout team finished five items this week. Two incident reviews are still open. Check what work shifted before revising the plan.",
        destination: "Operating Review (preview)",
        href: "/operating-review",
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
                <path d="M3 3v18h18" />
                <path d="m19 9-5 5-4-4-3 3" />
            </svg>
        ),
    },
    {
        label: "Bottlenecks",
        title: "Where is work waiting?",
        description: "Compare work in progress with the queue for review.",
        example:
            "Six of nine open checkout changes are waiting for review. Check the age of those requests before starting more work.",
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
                <path d="M5 22h14" />
                <path d="M5 2h14" />
                <path d="M17 22V2" />
                <path d="M7 22V2" />
            </svg>
        ),
    },
    {
        label: "Investment",
        title: "How did the work mix shift?",
        description: "Inspect the evidence behind estimated shares of engineering work.",
        example:
            "The estimated share of Operational/Support grew from 15% to 25% of checkout work. Review the linked support issues before adjusting the roadmap.",
        destination: "Investment",
        href: "/investment",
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
        label: "Reliability",
        title: "How stable were releases?",
        description: "Compare recent deployments with change failures and rework.",
        example:
            "Two of the last ten checkout deployments needed a rollback. Inspect their changes and follow-up fixes before the next release.",
        destination: "Quality",
        href: "/quality",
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
];

export default function VPEngineeringPage() {
    return (
        <>
            <header className="mx-auto max-w-4xl px-[min(6vw,1.5rem)] pt-12 pb-14 text-center sm:pt-16">
                <p className="text-xs uppercase tracking-[0.15em] text-(--ink-muted)">
                    For VP Engineering
                </p>
                <h1 className="mt-5 font-(--font-display) text-4xl leading-tight text-balance sm:text-5xl lg:text-6xl">
                    What can we finish with the capacity we have?
                </h1>
                <p className="mx-auto mt-5 max-w-2xl text-lg text-pretty text-(--ink-muted)">
                    Use past throughput and the remaining backlog to estimate a completion range.
                    Inspect where work is waiting before you change the plan.
                </p>
                <div className="mt-8 flex flex-wrap justify-center gap-4 text-sm font-medium">
                    <a
                        href="#example"
                        className="rounded-full bg-(--accent) px-[min(6vw,2rem)] py-3 text-(--accent-foreground) hover:opacity-90"
                    >
                        {CTA_LABELS.seeSampleForecast}
                    </a>
                    <Link
                        href="/marketing/pricing"
                        className="rounded-full border border-(--card-stroke) bg-(--card-70) px-[min(6vw,2rem)] py-3 hover:border-foreground/30"
                    >
                        {CTA_LABELS.seePricing}
                    </Link>
                </div>
            </header>
            <SampleForecast />
            <section className="mx-auto max-w-7xl px-[min(6vw,1.5rem)] py-16">
                <h2 className="text-center font-(--font-display) text-3xl text-balance sm:text-4xl">
                    What should you check before committing?
                </h2>
                <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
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
