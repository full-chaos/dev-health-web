"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import type { CustomerPushTokenCreateResponse } from "@/lib/admin/types";

/**
 * CHAOS-15098: the one-time token reveal of a create or a rotate, held above the page. The
 * [source_id] layout renders this provider keyed by the source id, so a revalidated page render
 * that swaps the page's content (a failed list read, the entitlement gate) and back keeps
 * the reveal; a row that remounts finds it here.
 *
 * The plaintext lives only in this provider's React state: never in storage, the URL, a cookie, a
 * log or analytics. It is cleared on dismiss, when the pathname moves off the page that showed it,
 * on a source change (the layout's key) and when the layout unmounts (leaving the source).
 */
type StoredReveal = {
    owner: string;
    pathname: string | null;
    data: CustomerPushTokenCreateResponse;
};

type TokenRevealContextValue = {
    /** The reveal for `owner` on the current pathname, or null. */
    revealFor: (owner: string) => CustomerPushTokenCreateResponse | null;
    show: (owner: string, data: CustomerPushTokenCreateResponse) => void;
    dismiss: () => void;
};

const TokenRevealContext = createContext<TokenRevealContextValue | null>(null);

/** The owner of the create form's reveal; a rotate's owner is the rotated token's id. */
export const CREATE_REVEAL_OWNER = "create";

export function TokenRevealProvider({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const [reveal, setReveal] = useState<StoredReveal | null>(null);

    // A pathname change drops the reveal, so returning to the page never shows the token again
    // (the state reset during render, not in an effect).
    const [seenPathname, setSeenPathname] = useState(pathname);
    if (seenPathname !== pathname) {
        setSeenPathname(pathname);
        if (reveal) setReveal(null);
    }

    const revealFor = useCallback(
        (owner: string) =>
            reveal && reveal.owner === owner && reveal.pathname === pathname ? reveal.data : null,
        [pathname, reveal],
    );
    const show = useCallback(
        (owner: string, data: CustomerPushTokenCreateResponse) =>
            setReveal({ owner, pathname, data }),
        [pathname],
    );
    const dismiss = useCallback(() => setReveal(null), []);
    const value = useMemo(() => ({ revealFor, show, dismiss }), [revealFor, show, dismiss]);

    return <TokenRevealContext.Provider value={value}>{children}</TokenRevealContext.Provider>;
}

export function useTokenReveal(): TokenRevealContextValue {
    const value = useContext(TokenRevealContext);
    if (!value) throw new Error("useTokenReveal must be used inside TokenRevealProvider");
    return value;
}
