import { TokenRevealProvider } from "@/components/admin/integrations/customer-push/TokenRevealProvider";

/**
 * CHAOS-15098: the source's one-time token reveal lives here, above the page, keyed by the source
 * id: a revalidated page render that swaps the page content keeps it, and another source starts
 * with none.
 */
export default async function CustomerPushSourceLayout({
    children,
    params,
}: {
    children: React.ReactNode;
    params: Promise<{ provider: string; source_id: string }>;
}) {
    const { source_id: sourceId } = await params;
    return <TokenRevealProvider key={sourceId}>{children}</TokenRevealProvider>;
}
