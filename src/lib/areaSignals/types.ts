// ── Area signals: the cross-area signal-card contract (CHAOS-2074) ────────────
//
// An `AreaSignal` is the resolved, render-ready descriptor for one sub-area of a
// decision area's landing page. The area landing (an RSC) resolves an
// `AreaSignal[]` for its area and hands it to {@link AreaHub}, which renders each
// as a severity-sorted signal card (metric + state) instead of a passive link
// (Framework A2a).
//
// Honest-state contract (owner decision 1): a signal whose metric is genuinely
// unavailable carries `state: "unavailable"` — never a fabricated value. Those
// cards render the {@link DataState} primitive and sink to the bottom of the
// sort. Real signals always sort first.
//
// This is the SHARED shape every area resolver returns. Govern is wired now;
// Diagnose / Improve resolvers (Phase 2) return the same shape.

import type { ConfidenceLevel, SignalDirection, SignalSeverity } from "@/lib/types";

/**
 * A sub-area surfaced as a signal card on its area's landing page.
 *
 * `state` reuses the canonical {@link SignalSeverity} ladder, widened with
 * `"unavailable"` (honest empty — render via DataState) and `"neutral"` (a
 * value worth surfacing that is NOT a severity, e.g. AI adoption %).
 */
export type AreaSignalState = SignalSeverity | "neutral" | "unavailable";

export type AreaSignal = {
    /** Stable id, mirrors the originating `NavAreaHubItem.id`. */
    id: string;
    /** Sub-area label (e.g. "Coverage", "Security"). */
    label: string;
    /** Destination route (already filter-decorated by AreaHub at render time). */
    href: string;
    /** Optional sub-group header within the area (Govern: "Quality" | "Risk"). */
    cluster?: string;
    /** Short metric name shown on the card (e.g. "Line coverage", "Open criticals"). */
    metricLabel: string;
    /**
     * Pre-formatted headline value via `@/lib/formatters` (e.g. "83%", "2").
     * Empty string when `state === "unavailable"`.
     */
    value: string;
    /**
     * Optional second line that names the number which set `state`, when that number is not the
     * headline `value` (AI Impact: the rework drag of AI-assisted work). Shown only where set.
     */
    driver?: string;
    /**
     * Optional line under the headline value naming the partial or unmarked runs behind it (the note of the served
     * report completeness counts). Shown only where set.
     */
    note?: string;
    /**
     * True when the card's backing read FAILED (a timeout or an error), as opposed to a read that
     * answered with nothing. A failed read is not an empty window: the card says it could not be
     * read. Only set together with `state: "unavailable"`.
     */
    failed?: boolean;
    /**
     * The server's reason for an empty answer (`filterEmptyReason`), carried as served; never derived.
     * Only set together with `state: "unavailable"`. A team that owns no repository
     * (`team_owns_no_repository`) is a state of its own, not "No data for this window".
     */
    emptyReason?: string;
    /** Severity ladder, widened with "neutral" / "unavailable" (honest states). */
    state: AreaSignalState;
    /** Optional trend glyph direction for the metric. */
    direction?: SignalDirection;
    /** Optional confidence in the resolved value. */
    confidence?: ConfidenceLevel;
    /**
     * R4-style low-value single surface (e.g. Feature Flags): render visually
     * secondary within its cluster rather than at equal billing.
     */
    demoted?: boolean;
    /**
     * Preview sub-area whose destination route does NOT yet exist (its nav child
     * is `preview: true` with no backing page). Such a card is rendered NON-CLICKABLE
     * — visible and honest ("No data for this window") but never a live `<Link>`,
     * so it can't 404. Distinct from `state === "unavailable"`, which is shared by
     * areas whose routes DO exist (Govern/Diagnose) and must stay clickable.
     */
    preview?: boolean;
};
