import { PublicAction } from "@/components/marketing/PublicAction";
import Image from "next/image";
import Link from "next/link";
import fcLogo from "@/assets/fc-logo.svg";
import { CTA_LABELS } from "@/lib/design/cta";

import { MarketingNavigation } from "./MarketingNavigation";
import { SelfHostingBadge, LICENSE_URL, SELF_HOSTING_GUIDE_URL } from "./SelfHosting";

/**
 * Shared chrome for every page rendered under the marketing surface.
 *
 * Used by:
 *   - `src/app/(marketing)/layout.tsx`  → wraps `/` (the home page)
 *   - `src/app/marketing/layout.tsx`    → wraps every `/marketing/*` route
 *
 * The two layout files exist because the canonical home (`/`) stays at the root
 * URL while every other marketing surface lives under `/marketing/*`. Both layouts
 * are thin wrappers around this component so the nav + footer are defined exactly
 * once.
 */

const FOOTER_LINKS: Record<
    string,
    ReadonlyArray<{ label: string; href: string; external?: boolean }>
> = {
    Product: [
        { label: "Context Fabric", href: "/marketing/context-fabric" },
        { label: "Features", href: "/#features" },
        { label: "Pricing", href: "/marketing/pricing" },
        { label: "How it works", href: "/#how-it-works" },
        { label: "Who it's for", href: "/#who-its-for" },
    ],
    Solutions: [
        { label: "VP Engineering", href: "/marketing/vp-engineering" },
        { label: "Platform / DevEx", href: "/marketing/platform-devex" },
        { label: "Engineering Managers", href: "/marketing/engineering-manager" },
        { label: "CTO / Architecture", href: "/marketing/cto-architecture" },
    ],
    Resources: [
        { label: "About", href: "/marketing/about" },
        {
            label: "Documentation",
            href: "https://docs.fullchaos.dev/",
            external: true,
        },
        {
            label: CTA_LABELS.selfHostingGuide,
            href: SELF_HOSTING_GUIDE_URL,
            external: true,
        },
        {
            label: "GitHub",
            href: "https://github.com/full-chaos/dev-health-ops",
            external: true,
        },
    ],
    Legal: [
        { label: CTA_LABELS.license, href: LICENSE_URL, external: true },
        { label: "Privacy", href: "/marketing/privacy" },
        { label: "Security", href: "/marketing/security" },
        { label: "Terms", href: "/marketing/terms" },
        {
            label: "Contact",
            href: "mailto:support@fullchaos.studio",
            external: true,
        },
    ],
};

export function MarketingShell({ children }: Readonly<{ children: React.ReactNode }>) {
    return (
        <div className="@container min-h-screen bg-(image:--hero-gradient) text-foreground">
            <nav className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-2 px-3 py-4 md:gap-4 md:p-6">
                <div className="mr-auto flex items-center gap-3">
                    <Link
                        href="/"
                        className="flex items-center"
                        aria-label={CTA_LABELS.devHealthHome}
                    >
                        <Image
                            src={fcLogo}
                            alt="Full Chaos Dev Health logo"
                            width={41}
                            height={40}
                            className="mr-2 h-10 w-auto"
                        />
                        <div className="flex flex-col">
                            <span className="text-sm font-semibold leading-tight tracking-tight md:text-lg">
                                Full Chaos{" "}
                            </span>
                            <span className="text-xs font-semibold tracking-tight text-(--ink-muted)">
                                Dev Health
                            </span>
                        </div>
                    </Link>
                    <SelfHostingBadge />
                </div>
                <Link
                    href="/auth/signup"
                    className="inline-flex min-h-11 items-center rounded-full bg-(--accent) px-3 py-2 text-sm font-medium text-(--accent-foreground) transition hover:opacity-90 md:order-last md:min-h-0 md:px-5"
                >
                    {CTA_LABELS.getStarted}
                </Link>
                <MarketingNavigation />
            </nav>

            {/* Below 20rem of available text space, long words overflow the page.
                Tables keep their intrinsic width and scroll inside their own wrapper. */}
            <main className="@max-xs:wrap-anywhere @max-xs:[&_table]:wrap-normal">{children}</main>

            <footer className="border-t border-(--card-stroke)">
                <div className="mx-auto grid max-w-7xl gap-8 px-6 py-12 @2xl:grid-cols-2 @5xl:grid-cols-5">
                    <div>
                        <p className="text-lg font-semibold">Full Chaos Dev Health</p>
                        <p className="mt-2 text-sm text-(--ink-muted)">
                            Explore team workflows and developer health. Self-hosting available.
                        </p>
                    </div>
                    {Object.entries(FOOTER_LINKS).map(([group, links]) => (
                        <div key={group}>
                            <p className="text-xs uppercase tracking-[0.15em] text-(--ink-muted)">
                                {group}
                            </p>
                            <ul className="mt-3 space-y-2">
                                {links.map((link) => (
                                    <li key={link.label}>
                                        {link.external ? (
                                            <PublicAction
                                                native
                                                action={
                                                    link.href === SELF_HOSTING_GUIDE_URL
                                                        ? "guide"
                                                        : undefined
                                                }
                                                href={link.href}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="text-sm text-(--ink-muted) transition hover:text-foreground"
                                            >
                                                {link.label}
                                            </PublicAction>
                                        ) : (
                                            <Link
                                                href={link.href}
                                                className="text-sm text-(--ink-muted) transition hover:text-foreground"
                                            >
                                                {link.label}
                                            </Link>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ))}
                </div>
                <div className="border-t border-(--card-stroke)">
                    <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-6">
                        <p className="text-xs text-(--ink-muted)">
                            &copy; {new Date().getFullYear()} Full Chaos Studios. All rights
                            reserved.
                        </p>
                        <p className="text-xs text-(--ink-muted)">Learning, not judgment.</p>
                    </div>
                </div>
            </footer>
        </div>
    );
}
