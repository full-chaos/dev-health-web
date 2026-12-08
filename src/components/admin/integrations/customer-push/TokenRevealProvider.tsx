"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import type { CustomerPushTokenCreateResponse } from "@/lib/admin/types";

/**
 * CHAOS-15098: the one-time token reveals of creates and rotates, held above the page. The
 * [source_id] layout renders this provider keyed by the source id, so a revalidated page render
 * that swaps the page's content (a failed list read, the entitlement gate) and back keeps them; a
 * row that remounts finds its reveal here.
 *
 * One reveal per owner (a rotated token's id, or the create form): a second rotate never replaces an
 * undismissed first one, and Done removes only its own. Every visit to a pathname gets a visit
 * number; an action captures it when it starts, and its answer shows a reveal only while that visit
 * lasts, so an answer that arrives after the user left and came back shows nothing.
 *
 * The plaintext lives only in this provider's React state: never in storage, the URL, a cookie, a
 * log or analytics. All reveals are cleared on a pathname change, on a source change (the layout's
 * key) and when the layout unmounts (leaving the source).
 */
type RevealState = {
    visit: number;
    reveals: Record<string, CustomerPushTokenCreateResponse>;
};

type TokenRevealContextValue = {
    /** The current visit: capture it when an action starts and pass it to show(). */
    visit: number;
    /** The reveal of `owner`, or null. */
    revealFor: (owner: string) => CustomerPushTokenCreateResponse | null;
    /** Shows `owner`'s reveal, unless the visit the action started in is over (then a no-op). */
    show: (owner: string, data: CustomerPushTokenCreateResponse, visit: number) => void;
    /** Removes `owner`'s reveal only. */
    dismiss: (owner: string) => void;
};

const TokenRevealContext = createContext<TokenRevealContextValue | null>(null);

/** The owner of the create form's reveal; a rotate's owner is the rotated token's id. */
export const CREATE_REVEAL_OWNER = "create";

export function TokenRevealProvider({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const [state, setState] = useState<RevealState>({ visit: 0, reveals: {} });

    // A pathname change starts a new visit and drops every reveal (a state reset during render, not
    // in an effect), so returning to the page never shows a token again and a late answer of the
    // earlier visit is ignored.
    const [seenPathname, setSeenPathname] = useState(pathname);
    if (seenPathname !== pathname) {
        setSeenPathname(pathname);
        setState((current) => ({ visit: current.visit + 1, reveals: {} }));
    }

    const revealFor = useCallback((owner: string) => state.reveals[owner] ?? null, [state]);
    const show = useCallback(
        (owner: string, data: CustomerPushTokenCreateResponse, visit: number) =>
            setState((current) =>
                current.visit === visit
                    ? { ...current, reveals: { ...current.reveals, [owner]: data } }
                    : current,
            ),
        [],
    );
    const dismiss = useCallback(
        (owner: string) =>
            setState((current) => {
                if (!(owner in current.reveals)) return current;
                const reveals = { ...current.reveals };
                delete reveals[owner];
                return { ...current, reveals };
            }),
        [],
    );
    const value = useMemo(
        () => ({ visit: state.visit, revealFor, show, dismiss }),
        [state.visit, revealFor, show, dismiss],
    );

    return <TokenRevealContext.Provider value={value}>{children}</TokenRevealContext.Provider>;
}

export function useTokenReveal(): TokenRevealContextValue {
    const value = useContext(TokenRevealContext);
    if (!value) throw new Error("useTokenReveal must be used inside TokenRevealProvider");
    return value;
}
