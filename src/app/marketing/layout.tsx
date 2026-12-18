import { MarketingShell } from "@/components/marketing/MarketingShell";

export default function MarketingSubrouteLayout({
    children,
}: Readonly<{ children: React.ReactNode }>) {
    return <MarketingShell>{children}</MarketingShell>;
}
