import { canTrackProductTelemetry, TELEMETRY_OPT_OUT_KEY } from "./config";
import { isMarketingStep, type MarketingStep } from "./marketing";

const key = "devhealth-public-steps";
const idle = 30 * 60 * 1000;

// Tab-local deduplication only. Neither the timestamp nor the set leaves the tab.
export function countPublicStep(action: MarketingStep | "sample_rendered") {
    if (typeof window === "undefined") return;
    try {
        if (
            !canTrackProductTelemetry() ||
            (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl ||
            // The general product tracker tolerates unreadable consent storage. Fail closed here.
            localStorage.getItem(TELEMETRY_OPT_OUT_KEY) === "true"
        )
            return;
        const now = Date.now();
        const previous = JSON.parse(sessionStorage.getItem(key) ?? "null");
        const seen = new Set<MarketingStep>();
        if (previous?.at <= now && now - previous.at < idle && Array.isArray(previous.steps)) {
            for (const step of previous.steps) if (isMarketingStep(step)) seen.add(step);
        }
        const step =
            action === "sample_rendered"
                ? seen.has("sample_shown")
                    ? "sample_opened"
                    : "sample_direct"
                : action;
        if (!isMarketingStep(step)) return;
        // Count one first arrival, even if a direct visitor later follows a sample link.
        const duplicate =
            seen.has(step) ||
            (action === "sample_rendered" &&
                (seen.has("sample_direct") || seen.has("sample_opened")));
        if (!duplicate) seen.add(step);
        sessionStorage.setItem(key, JSON.stringify({ at: now, steps: [...seen] }));
        if (duplicate) return;
        void fetch("/marketing/events", {
            method: "POST",
            credentials: "omit",
            referrerPolicy: "no-referrer",
            redirect: "error",
            keepalive: true,
            headers: { "X-Marketing-Step": step },
        }).catch(() => undefined); // No retries or logging of request details.
    } catch {
        // Blocked storage or delivery must never interrupt navigation.
    }
}
