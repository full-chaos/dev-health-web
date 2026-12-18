import type { Metadata } from "next";
import { MarketingShell } from "@/components/marketing/MarketingShell";

export const metadata: Metadata = {
    title: "Solutions — Full Chaos Dev Health",
    description:
        "Explore delivery, reliability and team health for engineering leaders, platform teams, managers and architects. Self-hosting available.",
    openGraph: {
        title: "Full Chaos Dev Health — Solutions for every engineering role",
        description:
            "See how engineering teams investigate delivery delays, workload and software risk.",
        type: "website",
        siteName: "Full Chaos Dev Health",
        images: [
            {
                url: "/opengraph-image.png",
                width: 1200,
                height: 630,
                alt: "Full Chaos Dev Health — Solutions",
            },
        ],
    },
};

export default function MarketingSubrouteLayout({
    children,
}: Readonly<{ children: React.ReactNode }>) {
    return <MarketingShell>{children}</MarketingShell>;
}
