"use client";

import { useSyncExternalStore } from "react";
import { useSession } from "next-auth/react";

import { useAdminTier } from "@/components/admin/AdminTierContext";
import { browserAcrClientConfig } from "@/lib/ask-dev/acr-browser-config";
import { isAskDevEnabled } from "@/lib/ask-dev/surface";

import { askDevTransportKind } from "./conversation/askDevTransport";
import { isAskDevTestMode } from "./conversation/testModeAnswer";

/**
 * Whether this tab may show Ask Dev (CHAOS-12306, decision 6):
 * - `off`: the `ask_dev` entitlement is off, or there is no transport (CHAOS-14918): no browser ACR
 *   client (`ACR_OAUTH_ISSUER` unset) and no test mode. Without one the panel has no composer, so
 *   no surface is drawn. The conversation reads the same decision (`askDevTransportKind`);
 * - `impersonating`: the browser ACR client is on and the session is impersonating. The browser
 *   holds no ACR token for that session (`acr-auth.ts`), so Ask Dev is hidden;
 * - `on`: otherwise. That includes a session still loading: a normal user's first session read
 *   must not hide Ask Dev and bring it back (codex r2 on #1680). An impersonating admin may see
 *   the launcher until the session is known; the token store gives that session no token, and
 *   the context clears its tokens on the first bind.
 *
 * The launcher, the panel, the shell's open state and shortcut, and the palette entry show only
 * on `on`. It reads only the session the provider already holds: it sends no request (P1-6).
 */
export type AskDevAvailability = "on" | "off" | "impersonating";

const noSubscription = () => () => undefined;
const clientOn = () => browserAcrClientConfig() !== undefined;
const transportOn = () => askDevTransportKind() !== "none";
// The server cannot read the browser's runtime config: it renders "client off", and so does the
// hydration render, so the two match. The client value applies right after hydration.
const clientOffOnServer = () => false;
// Test mode is a build constant, so the server knows it: its HTML already holds the Ask Dev row.
const transportOnServer = () => isAskDevTestMode();

export function useAskDevAvailability(): AskDevAvailability {
    const { features } = useAdminTier();
    const acrClient = useSyncExternalStore(noSubscription, clientOn, clientOffOnServer);
    const transport = useSyncExternalStore(noSubscription, transportOn, transportOnServer);
    const { data: session } = useSession();
    if (!isAskDevEnabled(features) || !transport) return "off";
    if (!acrClient) return "on";
    const user = session?.user;
    if (user?.is_impersonating) return "impersonating";
    return "on";
}
