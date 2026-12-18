import type { Metadata } from "next";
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
const title = "Where is engineering work getting stuck?";
const previewTitle = title + " | Full Chaos Dev Health";
const description =
    "Trace delays from issues to pull requests and deployments. Explore a sample investigation and check the evidence without signing in.";

export const metadata: Metadata = {
    title,
    description,
    openGraph: {
        title: previewTitle,
        description,
        url: "/",
        type: "website",
        siteName: "Full Chaos Dev Health",
        images: [
            {
                url: "/opengraph-image.png",
                width: 1200,
                height: 630,
                alt: "Full Chaos Dev Health — Engineering Intelligence",
            },
        ],
    },
    twitter: {
        card: "summary_large_image",
        title: previewTitle,
        description,
        images: ["/opengraph-image.png"],
    },
};

export default function MarketingHomeLayout({ children }: Readonly<{ children: React.ReactNode }>) {
    return <MarketingShell>{children}</MarketingShell>;
}
