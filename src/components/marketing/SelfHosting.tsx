import { CTA_LABELS } from "@/lib/design/cta";

export const SELF_HOSTING_GUIDE_URL = "https://docs.fullchaos.dev/operate/install/";
export const LICENSE_URL = "https://github.com/full-chaos/dev-health-ops/blob/main/LICENSE.md";

export function LicenseLink() {
    return (
        <a
            href={LICENSE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm text-(--accent-text) underline underline-offset-4"
        >
            {CTA_LABELS.license}
        </a>
    );
}

export function SelfHostingBadge() {
    return (
        <div className="hidden items-center gap-3 lg:flex">
            <span className="rounded-full border border-(--card-stroke) bg-(--card-70) px-2.5 py-1 text-xs text-(--ink-muted)">
                Self-hosting available
            </span>
            <LicenseLink />
        </div>
    );
}

export function SelfHostingSection() {
    return (
        <section className="mx-auto max-w-7xl px-6 pb-24">
            <div className="rounded-3xl border border-(--card-stroke) bg-(--card-80) p-8 text-center sm:p-12">
                <h2 className="font-(--font-display) text-3xl sm:text-4xl">
                    Run Dev Health on your infrastructure
                </h2>
                <p className="mx-auto mt-4 max-w-xl text-sm text-(--ink-muted)">
                    Review the license for your intended use, then check the installation
                    requirements for your environment.
                </p>
                <div className="mt-8 flex flex-wrap items-center justify-center gap-6">
                    <a
                        href={SELF_HOSTING_GUIDE_URL}
                        className="rounded-full bg-(--accent) px-8 py-3 text-sm font-medium text-white transition hover:opacity-90"
                    >
                        {CTA_LABELS.selfHostingGuide}
                    </a>
                    <LicenseLink />
                </div>
            </div>
        </section>
    );
}
