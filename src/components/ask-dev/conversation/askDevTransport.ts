"use client";

import { browserAcrClientConfig } from "@/lib/ask-dev/acr-browser-config";
import { acrBrowserTransport } from "@/lib/ask-dev/acr-transport";

import { isAskDevTestMode } from "./testModeAnswer";
import { testModeTransport } from "./testModeTransport";
import type { AskDevTransport } from "./transport";

/**
 * The one transport decision: availability and the conversation both read it (CHAOS-14938).
 * - `acr`: the browser ACR client is configured (`ACR_OAUTH_ISSUER`);
 * - `test`: no ACR client, and a non-production build with test mode on. A production build
 *   inlines test mode as `false`, so it is never `test` there;
 * - `none`: neither. Ask Dev is not drawn.
 */
export type AskDevTransportKind = "acr" | "test" | "none";

export function askDevTransportKind(): AskDevTransportKind {
    if (browserAcrClientConfig() !== undefined) return "acr";
    return isAskDevTestMode() ? "test" : "none";
}

/** The transport of that kind; `null` for `none` (and on the server, where test mode has none). */
export function askDevTransport(): AskDevTransport | null {
    const kind = askDevTransportKind();
    if (kind === "acr") return acrBrowserTransport();
    return kind === "test" ? testModeTransport() : null;
}
