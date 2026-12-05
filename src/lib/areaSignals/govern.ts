// ── Govern area signal resolver (CHAOS-2074) ──────────────────────────────────
//
// Resolves the Govern landing's sub-area signal cards. This is the REFERENCE
// resolver for the shared area-signal pattern (Phase 2 mirrors it for Diagnose /
// Improve): it fetches every backing source IN PARALLEL (`Promise.all`, no
// serial N+1), then maps each source onto an `AreaSignal` whose static metadata
// (label, href, cluster, demoted) comes from the single nav source of truth
// (`navAreas` → Govern → hubItems).
//
// Honest-state contract (owner decision 1): a sub-area whose value cannot be
// resolved is emitted with `state: "unavailable"` and an empty `value` — never a
// fabricated number — and sinks to the bottom of the sort.
//
// Severity policy per the confirmed data contract:
//   - "Derive": run `deriveState` on the headline value with the metric's
//     polarity + family thresholds.
//   - "Returned": reuse the server-resolved severity (home REST `signals[]`,
//     compoundingRisk rows, feature-flag friction severity).

import { auth } from "@/lib/auth";
import { getHomeDataViaGraphQL } from "@/lib/graphql/homeFetchers";
import { fetchFeatureFlagsData } from "@/lib/feature-flags/fetchers";
import { graphqlFetch } from "@/lib/graphql/server";
import { SECURITY_KPI_LABELS } from "@/lib/security/kpiLabels";
import { COMPOUNDING_RISK_QUERY, SECURITY_OVERVIEW_QUERY } from "@/lib/graphql/queries";
import type {
    CompoundingRiskResult,
    CompoundingRiskSeverity,
    SecurityOverview,
} from "@/lib/graphql/__generated__/types";
import {
    SAMPLE_GOVERN_COMPOUNDING_RISK,
    SAMPLE_GOVERN_SECURITY_OVERVIEW,
} from "./govern-sample-data";
import { homeDeltaReading, type HomeDeltaReading } from "./homeDelta";
import { getAreaById, type NavAreaHubItem } from "@/lib/navigation/areas";
import { fetchCoverageMetrics, fetchRiskMetrics, fetchTestOpsData } from "@/lib/testops/fetchers";
import type { AnalyticsRequestInput, TimeseriesResult } from "@/lib/graphql/schemas/analytics";
import type { MetricFilter } from "@/lib/filters/types";
import { formatNumber, formatPercent } from "@/lib/formatters";
import { incompleteNote } from "@/lib/testops/reportCompleteness";
import { logger } from "@/lib/logger";
import type { CockpitSignal, MetricDelta } from "@/lib/types";
import { teamOwnsNoRepository } from "@/lib/metrics/filterEmptyReason";
import type { TestOpsData } from "@/lib/testops/types";

import {
    COVERAGE_THRESHOLDS,
    DELIVERY_RISK_THRESHOLDS,
    FLAKE_THRESHOLDS,
    PIPELINE_SHORTFALL_THRESHOLDS,
    deriveState,
} from "./deriveState";
import { markFailedSignals } from "./failedRead";
import type { AreaSignal, AreaSignalState } from "./types";

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Latest bucket value for a measure in an analytics timeseries result. */
function latestMeasure(timeseries: TimeseriesResult[], measure: string): number | undefined {
    const matching = timeseries.filter((t) => t.measure === measure);
    // The served ORG series is the true org rate: show it (CHAOS-9736). Without one, a single
    // series is the answer; more than one has no single value and gets no web-made roll-up (CHAOS-6140).
    const org = matching.filter((t) => t.scope === "ORG");
    const candidates = org.length > 0 ? org : matching;
    if (candidates.length !== 1) return undefined;
    const series = candidates[0];
    if (series.buckets.length === 0) return undefined;
    // A null latest bucket is "no value", never a 0 that would derive a state.
    return series.buckets[series.buckets.length - 1].value ?? undefined;
}

/** The note of the counts of the bucket `latestMeasure` reads (same series rule); undefined when none is served. */
function latestIncompleteNote(timeseries: TimeseriesResult[], measure: string): string | undefined {
    const matching = timeseries.filter((t) => t.measure === measure);
    const org = matching.filter((t) => t.scope === "ORG");
    const candidates = org.length > 0 ? org : matching;
    if (candidates.length !== 1) return undefined;
    const buckets = candidates[0].buckets;
    return buckets.length === 0
        ? undefined
        : incompleteNote(buckets[buckets.length - 1].reportCompleteness);
}

/** Map a backend compounding-risk severity onto the cockpit severity ladder. */
function mapCompoundingSeverity(severity: CompoundingRiskSeverity): AreaSignalState {
    switch (severity) {
        case "HIGH":
            return "critical";
        case "ELEVATED":
            return "medium";
        case "LOW":
            return "low";
        default:
            return "unavailable"; // UNKNOWN
    }
}

/** Map a feature-flag friction severity onto the cockpit severity ladder. */
function mapFrictionSeverity(
    severity: "low" | "moderate" | "high" | "critical" | null,
): AreaSignalState {
    // A null severity means the friction bucket was missing: unavailable, not healthy.
    if (severity === null) return "unavailable";
    return severity === "moderate" ? "medium" : severity;
}

/** Find a home `signals[]` entry by its backend metric key. */
function homeSignalByMetric(
    signals: CockpitSignal[] | undefined,
    metric: string,
): CockpitSignal | undefined {
    return signals?.find((s) => s.metric === metric);
}

/**
 * The Quality / Incident Correlation card from the home change-failure-rate signal. A served row
 * whose window has no data is "unavailable" (the card's no-data state), never the 0 placeholder.
 */
function changeFailureResolution(
    signal: CockpitSignal | undefined,
    delta: HomeDeltaReading | undefined,
) {
    if (!signal || (delta && !delta.hasData)) return UNAVAILABLE;
    return {
        state: signal.severity,
        value: delta ? formatPercent(delta.value) : signal.current_value,
        ...(signal.driver ? { driver: signal.driver } : {}),
    };
}

/**
 * Build an `AreaSignal` from its nav descriptor + resolved state/value. Pulls
 * label / href / cluster / demoted from the descriptor so the card metadata
 * stays anchored to the single nav source of truth.
 */
function buildSignal(
    descriptor: NavAreaHubItem,
    resolved: {
        state: AreaSignalState;
        value: string;
        metricLabel?: string;
        driver?: string;
        note?: string;
        emptyReason?: string;
    },
): AreaSignal {
    return {
        id: descriptor.id,
        label: descriptor.label,
        href: descriptor.href,
        cluster: descriptor.cluster,
        metricLabel: resolved.metricLabel ?? descriptor.metricLabel ?? descriptor.label,
        value: resolved.value,
        state: resolved.state,
        ...(resolved.driver ? { driver: resolved.driver } : {}),
        ...(resolved.note ? { note: resolved.note } : {}),
        ...(resolved.emptyReason ? { emptyReason: resolved.emptyReason } : {}),
        demoted: descriptor.demoted,
    };
}

function stateRank(state: AreaSignalState): number {
    return {
        unavailable: -1,
        neutral: 0,
        low: 1,
        medium: 2,
        high: 3,
        critical: 4,
    }[state];
}

function worstResolution(
    resolutions: Array<{ state: AreaSignalState; value: string; note?: string } | undefined>,
): { state: AreaSignalState; value: string; note?: string } {
    const available = resolutions.filter(
        (resolution): resolution is { state: AreaSignalState; value: string; note?: string } =>
            resolution != null && resolution.state !== "unavailable",
    );
    return available.sort((a, b) => stateRank(b.state) - stateRank(a.state))[0] ?? UNAVAILABLE;
}

/** The unavailable (honest-empty) resolution — no fabricated value. */
const UNAVAILABLE = { state: "unavailable" as const, value: "" };

/** The reads each Govern card depends on, so a failed read marks only its own cards (CHAOS-8269). */
const SIGNAL_SOURCES: Record<string, readonly string[]> = {
    testops: ["testops", "coverage"],
    quality: ["home"],
    "incident-correlation": ["home"],
    security: ["security"],
    risk: ["risk"],
    "risk-compounding": ["compounding"],
    "feature-flags": ["feature-flags"],
};

// ── Resolver ──────────────────────────────────────────────────────────────────

/**
 * Resolve the Govern area's signal cards.
 *
 * @param filters  Active metric filter (drives the analytics date range).
 * @param isTestMode  Render deterministic sample data without hitting the API.
 * @param prefetched  Optional prefetched data from the calling page. When the
 *   page has already called fetchTestOpsData with a batch that covers
 *   PIPELINE_SUCCESS_RATE, TEST_FLAKE_RATE, and COVERAGE_LINE_PCT, pass it
 *   here to avoid a duplicate analytics POST per render.
 */
export async function getGovernSignals(
    filters: MetricFilter,
    isTestMode = false,
    prefetched?: { testOpsData?: TestOpsData },
): Promise<AreaSignal[]> {
    const govern = getAreaById("govern");
    if (!govern) return [];

    // Descriptor lookup by id — card metadata is owned by `navAreas`.
    const byId = new Map(govern.hubItems.map((item) => [item.id, item]));
    const descriptor = (id: string): NavAreaHubItem | undefined => byId.get(id);

    // Shared analytics date range (mirrors the TestOps landing's own derivation).
    const rangeDays = filters.time?.range_days ?? 14;
    const today = new Date();
    const endDate = filters.time?.end_date ?? today.toISOString().slice(0, 10);
    const startDate =
        filters.time?.start_date ??
        new Date(today.getTime() - rangeDays * 86_400_000).toISOString().slice(0, 10);
    const dateRange = { startDate, endDate };

    const analyticsBatch: AnalyticsRequestInput = {
        timeseries: [
            {
                dimension: "TEAM",
                measure: "PIPELINE_SUCCESS_RATE",
                interval: "DAY",
                dateRange,
            },
            {
                dimension: "TEAM",
                measure: "TEST_FLAKE_RATE",
                interval: "DAY",
                dateRange,
            },
            {
                dimension: "TEAM",
                measure: "COVERAGE_LINE_PCT",
                interval: "DAY",
                dateRange,
            },
        ],
        breakdowns: [],
    };

    // Resolve the org scope server-side (the client hooks rely on a provider; the
    // analytics/feature-flag fetchers resolve it internally, but the direct
    // GraphQL calls below need it threaded in as a variable AND `X-Org-Id`).
    // No org on the session: the org-scoped reads below are skipped (cards read
    // "unavailable"), never sent with an empty or made-up org.
    const orgId = isTestMode ? "default-org" : await resolveOrgId();

    // No org on the session (CHAOS-8272): nothing can be read and nothing FAILED. Every card is
    // unavailable ("No data for this window"), never "Could not be read", and no read is made, not even
    // the ones that resolve the org themselves (CHAOS-8269).
    if (!orgId) {
        const noOrg: AreaSignal[] = [];
        for (const id of [
            "testops",
            "quality",
            "security",
            "risk",
            "risk-compounding",
            "incident-correlation",
            "feature-flags",
        ]) {
            const d = descriptor(id);
            if (d) noOrg.push(buildSignal(d, UNAVAILABLE));
        }
        return noOrg;
    }

    // ── Fetch every source in parallel (no serial N+1) ──────────────────────────
    // When the calling page has already fetched testOpsData with a batch that
    // covers PIPELINE_SUCCESS_RATE, TEST_FLAKE_RATE, and COVERAGE_LINE_PCT (all
    // three measures this resolver needs), reuse it to avoid a duplicate POST.
    const failedSources = new Set<string>();
    const [homeData, testOps, coverage, risk, security, compounding, featureFlags] =
        await Promise.all([
            safe(() => getHomeDataViaGraphQL(filters), "home", failedSources),
            prefetched?.testOpsData
                ? Promise.resolve(prefetched.testOpsData)
                : orgId
                  ? safe(
                        () => fetchTestOpsData(analyticsBatch, isTestMode),
                        "testops",
                        failedSources,
                    )
                  : Promise.resolve(undefined),
            orgId
                ? safe(
                      () => fetchCoverageMetrics(analyticsBatch, isTestMode),
                      "coverage",
                      failedSources,
                  )
                : Promise.resolve(undefined),
            orgId
                ? // The governance page has no scope bar of its own: Delivery Risk stays organization-wide.
                  safe(() => fetchRiskMetrics(analyticsBatch, isTestMode), "risk", failedSources)
                : Promise.resolve(undefined),
            safe(
                () =>
                    isTestMode
                        ? Promise.resolve(SAMPLE_GOVERN_SECURITY_OVERVIEW)
                        : !orgId
                          ? Promise.resolve(undefined)
                          : graphqlFetch<{ securityOverview: SecurityOverview }>(
                                SECURITY_OVERVIEW_QUERY,
                                { orgId, filters: { openOnly: true } },
                                { orgId },
                            ).then((r) => r.securityOverview),
                "security",
                failedSources,
            ),
            safe(
                () =>
                    isTestMode
                        ? Promise.resolve(SAMPLE_GOVERN_COMPOUNDING_RISK)
                        : !orgId
                          ? Promise.resolve(undefined)
                          : graphqlFetch<{ compoundingRisk: CompoundingRiskResult }>(
                                COMPOUNDING_RISK_QUERY,
                                { orgId, filter: null },
                                { orgId },
                            ).then((r) => r.compoundingRisk),
                "compounding",
                failedSources,
            ),
            safe(
                () => fetchFeatureFlagsData(dateRange, isTestMode),
                "feature-flags",
                failedSources,
            ),
        ]);

    const signals: AreaSignal[] = [];
    const push = (
        id: string,
        resolved: {
            state: AreaSignalState;
            value: string;
            metricLabel?: string;
            note?: string;
            emptyReason?: string;
        },
    ) => {
        const d = descriptor(id);
        if (d) signals.push(buildSignal(d, resolved));
    };

    // ── Cluster: Quality ────────────────────────────────────────────────────────

    const hasCoverageSeries = (coverage?.timeseries ?? []).some(
        (t) => t.measure === "COVERAGE_LINE_PCT",
    );
    const coveragePct = hasCoverageSeries
        ? latestMeasure(coverage?.timeseries ?? [], "COVERAGE_LINE_PCT")
        : latestMeasure(testOps?.coverage.timeseries ?? [], "COVERAGE_LINE_PCT");
    const coverageResolution =
        coveragePct != null
            ? {
                  state: deriveState(coveragePct, {
                      thresholds: COVERAGE_THRESHOLDS,
                      direction: "higherIsBetter",
                  }),
                  value: `${formatPercent(coveragePct)} coverage`,
              }
            : undefined;

    const flakePct = latestMeasure(testOps?.tests.timeseries ?? [], "TEST_FLAKE_RATE");
    // The runs behind the flake rate are named on the card only when the flake rate is the headline (see worstResolution).
    const flakeNote = latestIncompleteNote(testOps?.tests.timeseries ?? [], "TEST_FLAKE_RATE");
    const testsResolution =
        flakePct != null
            ? {
                  ...(flakeNote ? { note: flakeNote } : {}),
                  state: deriveState(flakePct, {
                      thresholds: FLAKE_THRESHOLDS,
                      direction: "lowerIsBetter",
                  }),
                  value: `${formatPercent(flakePct)} flake`,
              }
            : undefined;

    const successPct = latestMeasure(testOps?.pipelines.timeseries ?? [], "PIPELINE_SUCCESS_RATE");
    const pipelineResolution =
        successPct != null
            ? {
                  state: deriveState(Math.max(0, 100 - successPct), {
                      thresholds: PIPELINE_SHORTFALL_THRESHOLDS,
                      direction: "lowerIsBetter",
                  }),
                  value: `${formatPercent(successPct)} success`,
              }
            : undefined;

    const testopsResolution = worstResolution([
        pipelineResolution,
        testsResolution,
        coverageResolution,
    ]);
    // The served reason of an answer with no value (a team that owns no repository): carried as
    // served so the card does not read as "No data". A card with a value is never touched.
    const testopsEmptyReason = [
        testOps?.pipelines.filterEmptyReason,
        testOps?.tests.filterEmptyReason,
        testOps?.coverage.filterEmptyReason,
        coverage?.filterEmptyReason,
    ].find(teamOwnsNoRepository);
    push(
        "testops",
        testopsResolution.state === "unavailable" && testopsEmptyReason
            ? { ...testopsResolution, emptyReason: testopsEmptyReason }
            : testopsResolution,
    );

    // Quality — home REST signals[change_failure_rate].severity (RETURNED).
    const qualitySignal = homeSignalByMetric(homeData?.signals, "change_failure_rate");
    const qualityDelta = homeDeltaReading(homeData?.deltas, "change_failure_rate");
    push("quality", changeFailureResolution(qualitySignal, qualityDelta));

    // ── Cluster: Risk ─────────────────────────────────────────────────────────────

    // Security — GraphQL securityOverview kpis, DERIVE by counts. The value and the
    // label follow the count that sets the state, so the number always matches its
    // words: critical first, then high, then the open total.
    const securityKpis = security?.kpis;
    if (
        securityKpis &&
        Number.isFinite(securityKpis.critical) &&
        Number.isFinite(securityKpis.high) &&
        Number.isFinite(securityKpis.openTotal)
    ) {
        const { critical, high, openTotal } = securityKpis;
        if (critical >= 1) {
            push("security", {
                state: "critical",
                value: formatNumber(critical),
                metricLabel: SECURITY_KPI_LABELS.critical,
            });
        } else if (high >= 1) {
            push("security", {
                state: "high",
                value: formatNumber(high),
                metricLabel: SECURITY_KPI_LABELS.high,
            });
        } else {
            push("security", {
                state: openTotal > 0 ? "medium" : "low",
                value: formatNumber(openTotal),
                metricLabel: SECURITY_KPI_LABELS.open,
            });
        }
    } else {
        push("security", UNAVAILABLE);
    }

    // Delivery Risk — fetchRiskMetrics release_confidence (0–1 ×100), DERIVE (higher=better).
    const releaseConfidence = risk?.release_confidence;
    push(
        "risk",
        releaseConfidence != null
            ? {
                  state: deriveState(releaseConfidence * 100, {
                      thresholds: DELIVERY_RISK_THRESHOLDS,
                      direction: "higherIsBetter",
                  }),
                  value: formatPercent(releaseConfidence * 100),
              }
            : UNAVAILABLE,
    );

    // Compounding Risk — GraphQL compoundingRisk rows[].severity (RETURNED, worst).
    // Pushed before Incident Correlation: the push order decides between cards of
    // equal severity, and it follows the approved overview order (see areas.ts).
    const worstRow = pickWorstCompoundingRow(compounding);
    push(
        "risk-compounding",
        worstRow
            ? {
                  state: mapCompoundingSeverity(worstRow.severity),
                  value: worstRow.score != null ? formatNumber(worstRow.score) : "",
              }
            : UNAVAILABLE,
    );

    // Incident Correlation — home REST signals[change_failure_rate].severity (RETURNED).
    // Same backend metric as Quality; the two surfaces frame it differently.
    push("incident-correlation", changeFailureResolution(qualitySignal, qualityDelta));

    // Feature Flags — fetchFeatureFlagsData summary (RETURNED severity). A normal Risk card.
    const ffSummary = featureFlags?.summary;
    push(
        "feature-flags",
        ffSummary
            ? {
                  state: mapFrictionSeverity(ffSummary.releaseFrictionSeverity),
                  value: formatNumber(ffSummary.activeFlags),
              }
            : UNAVAILABLE,
    );

    return markFailedSignals(signals, SIGNAL_SOURCES, failedSources);
}

/** Pick the worst compounding-risk row by severity rank then score. */
function pickWorstCompoundingRow(
    result: CompoundingRiskResult | undefined,
): { severity: CompoundingRiskSeverity; score?: number | null } | undefined {
    const rows = result?.rows ?? [];
    if (rows.length === 0) return undefined;
    const rank: Record<CompoundingRiskSeverity, number> = {
        HIGH: 0,
        ELEVATED: 1,
        LOW: 2,
        UNKNOWN: 3,
    };
    return [...rows].sort((a, b) => {
        const bySev = rank[a.severity] - rank[b.severity];
        if (bySev !== 0) return bySev;
        return (b.score ?? 0) - (a.score ?? 0);
    })[0];
}

/** Resolve the org scope from the auth session (mirrors the area fetchers). */
async function resolveOrgId(): Promise<string | null> {
    const session = await auth();
    return (session?.user?.org_id as string | undefined) || null;
}

/**
 * Run a source fetch, swallowing failures to `undefined` so one dead source
 * degrades to a single honest-empty card instead of failing the whole area.
 */
async function safe<T>(
    fn: () => Promise<T>,
    source: string,
    failedSources: Set<string>,
): Promise<T | undefined> {
    try {
        return await fn();
    } catch (error) {
        // The backend text goes to the log only; the card says "could not be read" (CHAOS-8269).
        logger.error({ err: error, source }, "Govern signal source failed");
        failedSources.add(source);
        return undefined;
    }
}
