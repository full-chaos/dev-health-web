import { marketingMetadata } from "@/lib/marketing-metadata";
import { MarketingShell } from "@/components/marketing/MarketingShell";

/**
 * Route group `(marketing)` exists ONLY so the home page (`/`) can share the
 * same chrome as `/marketing/*` without changing its canonical URL. Every
 * other marketing page lives under the real `/marketing/*` prefix — see
 * `src/app/marketing/`.
 *
 * Adding new routes to this group is an anti-pattern: it puts content under
 * the URL root with no namespace and was the original cause of the
 * orphaned-landing-pages issue (`/vp-engineering`, `/pricing`, etc. all sat
 * at the root with no discoverability).
 */
export const metadata = marketingMetadata("/");

export default function MarketingHomeLayout({ children }: Readonly<{ children: React.ReactNode }>) {
    return <MarketingShell>{children}</MarketingShell>;
}
