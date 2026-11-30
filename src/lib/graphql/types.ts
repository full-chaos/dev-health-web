/**
 * GraphQL types for dev-health-ops analytics API.
 * Mirrors the ops GraphQL contract (`contracts/graphql/v1/schema.graphql` in dev-health-ops, copied
 * verbatim to `schema.graphql` next to this file).
 */

// ==== Enums ====

export type DimensionInput = "TEAM" | "REPO" | "AUTHOR" | "WORK_TYPE" | "THEME" | "SUBCATEGORY";

export type MeasureInput =
    | "COUNT"
    | "CHURN_LOC"
    | "CYCLE_TIME_HOURS"
    | "THROUGHPUT"
    | "PIPELINE_SUCCESS_RATE"
    | "PIPELINE_FAILURE_RATE"
    | "PIPELINE_DURATION_P95"
    | "PIPELINE_QUEUE_TIME"
    | "PIPELINE_RERUN_RATE"
    | "TEST_PASS_RATE"
    | "TEST_FAILURE_RATE"
    | "TEST_FLAKE_RATE"
    | "TEST_SUITE_DURATION_P95"
    | "COVERAGE_LINE_PCT"
    | "COVERAGE_BRANCH_PCT"
    | "COVERAGE_DELTA_PCT"
    | "FLAG_FRICTION_DELTA"
    | "FLAG_ERROR_RATE_DELTA"
    | "FLAG_COVERAGE_RATIO"
    | "FLAG_ACTIVATION_RATE";

export type BucketIntervalInput = "DAY" | "WEEK" | "MONTH";

export type ScopeLevelInput = "ORG" | "TEAM" | "REPO" | "SERVICE" | "DEVELOPER";

// ==== Input Types ====

export interface DateRangeInput {
    startDate: string; // YYYY-MM-DD
    endDate: string; // YYYY-MM-DD
}

export interface TimeseriesRequestInput {
    dimension: DimensionInput;
    measure: MeasureInput;
    interval: BucketIntervalInput;
    dateRange: DateRangeInput;
}

export interface BreakdownRequestInput {
    dimension: DimensionInput;
    measure: MeasureInput;
    dateRange: DateRangeInput;
    topN?: number;
}

export interface SankeyRequestInput {
    path: DimensionInput[];
    measure: MeasureInput;
    dateRange: DateRangeInput;
    maxNodes?: number;
    maxEdges?: number;
    useInvestment?: boolean;
}

export interface FlowMatrixRequestInput {
    dimension: DimensionInput;
    measure: MeasureInput;
    dateRange: DateRangeInput;
    maxNodes?: number;
    maxEdges?: number;
    useInvestment?: boolean;
}

// ==== Filter Input Types ====

export interface ScopeFilterInput {
    level?: ScopeLevelInput;
    ids?: string[];
}

export interface WhoFilterInput {
    developers?: string[];
    roles?: string[];
}

export interface WhatFilterInput {
    repos?: string[];
    services?: string[];
}

export interface WhyFilterInput {
    workCategory?: string[];
    issueType?: string[];
}

export interface HowFilterInput {
    flowStage?: string[];
}

export interface FilterInput {
    scope?: ScopeFilterInput;
    who?: WhoFilterInput;
    what?: WhatFilterInput;
    why?: WhyFilterInput;
    how?: HowFilterInput;
}

export interface AnalyticsRequestInput {
    timeseries?: TimeseriesRequestInput[];
    breakdowns?: BreakdownRequestInput[];
    sankey?: SankeyRequestInput;
    flowMatrix?: FlowMatrixRequestInput;
    useInvestment?: boolean;
    filters?: FilterInput;
    evidenceQualityGroupBy?: DimensionInput;
}

// ==== Output Types ====

export interface TimeseriesBucket {
    date: string;
    /** null when the backend had no data for the bucket (missing is not zero). */
    value: number | null;
}

export interface TimeseriesResult {
    dimension: string;
    dimensionValue: string;
    measure: string;
    buckets: TimeseriesBucket[];
}

export interface BreakdownItem {
    key: string;
    value: number;
}

export interface BreakdownResult {
    dimension: string;
    measure: string;
    items: BreakdownItem[];
}

export interface SankeyNode {
    id: string;
    label: string;
    dimension: string;
    value: number;
}

export interface SankeyEdge {
    source: string;
    target: string;
    value: number;
}

export interface SankeyCoverage {
    teamCoverage: number | null;
    repoCoverage: number | null;
    /** Share (0..1) of the window's work units that carry an issue size; null = not measured. */
    sizingCoverage?: number | null;
    /** Work units without an issue size (each counts as 1 work unit); null = not measured. */
    unsizedUnitCount?: number | null;
}

export interface SankeyResult {
    nodes: SankeyNode[];
    edges: SankeyEdge[];
    /** null when the backend's coverage query failed and degraded by design. */
    coverage?: SankeyCoverage | null;
    /** CHAOS-4241: unit of node/edge `value` — "WORK_UNITS" or "ISSUE_SIZE". */
    unit?: string;
}

export interface FlowMatrixResult {
    nodes: SankeyNode[];
    edges: SankeyEdge[];
}

export interface EvidenceQualityStatsResult {
    mean?: number | null;
    stddev?: number | null;
    total: number;
    bandCounts: Record<string, number>;
    /** Work units the theme mix leaves out for too little text; null/absent = not measured. */
    uncategorizedCount?: number | null;
}

export interface AnalyticsResult {
    timeseries: TimeseriesResult[];
    breakdowns: BreakdownResult[];
    sankey?: SankeyResult;
    flowMatrix?: FlowMatrixResult;
    evidenceQualityDistribution?: Record<string, number> | null;
    evidenceQualityStats?: EvidenceQualityStatsResult | null;
}

export interface CatalogValueItem {
    value: string;
    count: number;
}

export interface CatalogLimits {
    maxDays: number;
    maxBuckets: number;
    maxTopN: number;
    maxSankeyNodes: number;
    maxSankeyEdges: number;
    maxSubRequests: number;
}

export interface CatalogDimension {
    name: string;
    description: string;
}

export interface CatalogMeasure {
    name: string;
    description: string;
}

export interface CatalogResult {
    dimensions: CatalogDimension[];
    measures: CatalogMeasure[];
    limits: CatalogLimits;
    values?: CatalogValueItem[];
}

// ==== Query Response Wrappers ====

export interface GraphQLResponse<T> {
    data?: T;
    errors?: Array<{
        message: string;
        extensions?: {
            code?: string;
            [key: string]: unknown;
        };
    }>;
}

export interface CatalogQueryResponse {
    catalog: CatalogResult;
    orgId: string;
    dimension?: DimensionInput;
    filters?: FilterInput;
}

export interface AnalyticsQueryResponse {
    analytics: AnalyticsResult;
}

// ==== Code Health Types ====

export interface BusFactorScopeInput {
    repoId?: string | null;
    teamId?: string | null;
}

export interface PullRequestReview {
    reviewId: string;
    reviewer: string;
    state: string;
    submittedAt: string;
}

export interface PullRequestCommit {
    hash: string;
    message?: string | null;
    authorName?: string | null;
    authorEmail?: string | null;
    authorWhen?: string | null;
    confidence?: number | null;
    provenance?: string | null;
    evidence?: string | null;
}

export interface PullRequestIssueLink {
    workItemId: string;
    confidence: number;
    provenance: string;
    evidence: string;
}

export interface PullRequestDetail {
    id: string;
    orgId: string;
    repoId: string;
    repoName?: string | null;
    number: number;
    title?: string | null;
    body?: string | null;
    state?: string | null;
    authorName?: string | null;
    authorEmail?: string | null;
    createdAt: string;
    mergedAt?: string | null;
    closedAt?: string | null;
    headBranch?: string | null;
    baseBranch?: string | null;
    additions?: number | null;
    deletions?: number | null;
    changedFiles?: number | null;
    firstReviewAt?: string | null;
    firstCommentAt?: string | null;
    changesRequestedCount: number;
    reviewsCount: number;
    commentsCount: number;
    reviews: PullRequestReview[];
    commits: PullRequestCommit[];
    linkedIssues: PullRequestIssueLink[];
}

export interface PrDetailQueryResponse {
    pr: PullRequestDetail | null;
}

export interface MaintainerShare {
    author: string;
    sharePercent: number;
}

export interface RepoBusFactor {
    repoId: string;
    repoName: string;
    value: number;
    topMaintainers: MaintainerShare[];
    evidenceSampleCount: number;
}

export interface BusFactorScope {
    repoId?: string | null;
    teamId?: string | null;
}

export interface BusFactor {
    orgId: string;
    scope: BusFactorScope;
    value: number;
    topMaintainers: MaintainerShare[];
    repos: RepoBusFactor[];
    evidenceSampleCount: number;
}

export interface BusFactorQueryResponse {
    busFactor: BusFactor;
}

// ==== Capacity Planning Types ====

export interface CapacityForecastInput {
    /** One team id. The schema keeps it with no deprecation mark; the capacity page sends teamIds. */
    teamId?: string;
    teamIds?: string[];
    workScopeId?: string;
    targetItems?: number;
    targetDate?: string;
    historyDays?: number;
    simulations?: number;
}

export interface CapacityForecastFilterInput {
    teamId?: string;
    workScopeId?: string;
    fromDate?: string;
    toDate?: string;
    limit?: number;
}

export interface CapacityForecast {
    forecastId: string;
    computedAt: string;
    teamId?: string | null;
    workScopeId?: string;
    backlogSize: number;
    targetItems?: number;
    targetDate?: string;
    p50Date?: string;
    p85Date?: string;
    p95Date?: string;
    p50Days?: number;
    p85Days?: number;
    p95Days?: number;
    p50Items?: number;
    p85Items?: number;
    p95Items?: number;
    throughputMean: number;
    throughputStddev: number;
    historyDays: number;
    insufficientHistory: boolean;
    highVariance: boolean;
    /**
     * The Monte Carlo runs behind the percentiles, as histograms (CHAOS-7624). Null or absent =
     * no distribution was stored for this forecast; never "every run was zero".
     */
    completionDistribution?: CapacityDistribution | null;
}

/** One simulated outcome and how many runs ended on it. */
export interface CapacityDistributionBin {
    /**
     * The outcome. In the days mode: the number of days after the day the forecast was computed,
     * the same axis as p50Days / p85Days / p95Days.
     */
    value: number;
    count: number;
    /**
     * The share of ALL the mode's runs that FINISHED on this value or a lower one (CHAOS-8477): 0
     * to 1, computed by the API. The chance curve is these points as served. In the days mode the
     * bin at `horizonDays` adds nothing to it, so the last share is below 1 when runs did not
     * finish inside the horizon.
     */
    cumulativeShare: number;
}

/** Per mode, ascending by value. A mode that did not simulate is null. */
export interface CapacityDistribution {
    /**
     * The number of simulation runs behind each mode (CHAOS-8477): the counts of one mode's bins
     * sum to it. The running share is served on each bin (`cumulativeShare`); the web adds up no
     * total and no share of its own.
     */
    runs: number;
    /**
     * The number of days-mode runs that did NOT finish inside the simulated horizon: the
     * simulation stops a run after `horizonDays` days and records it in the `days` bin at
     * `horizonDays`. Such a run is not done. Null = the days mode did not simulate.
     */
    unfinishedRuns?: number | null;
    /**
     * The horizon of the days simulation, in days, as served. A `days` bin with this value means
     * "this many days or more". The web has no horizon constant of its own.
     */
    horizonDays: number;
    /** Fixed-scope mode: days to complete the target items. */
    days?: CapacityDistributionBin[] | null;
    /** Fixed-date mode: items completed by the target date. */
    items?: CapacityDistributionBin[] | null;
}

export interface PageInfo {
    hasNextPage: boolean;
    hasPreviousPage: boolean;
    startCursor?: string;
    endCursor?: string;
}

export interface CapacityForecastEdge {
    node: CapacityForecast;
    cursor: string;
}

export interface CapacityForecastConnection {
    edges: CapacityForecastEdge[];
    pageInfo: PageInfo;
    totalCount: number;
}

export interface CapacityForecastQueryResponse {
    capacityForecast: CapacityForecast | null;
}

export interface CapacityForecastsQueryResponse {
    capacityForecasts: CapacityForecastConnection;
}

export interface ThroughputForecastInput {
    teamIds?: string[] | null;
    workScopeId?: string | null;
    backlogSize?: number | null;
    historyWeeks?: number;
}

export interface ThroughputRollingWindow {
    windowWeeks: number;
    meanWeeklyThroughput: number;
    sampleCount: number;
    insufficientHistory: boolean;
}

export interface ThroughputRiskOverlay {
    kind: string;
    score: number;
    label: string;
    value: number;
    threshold: number;
    active: boolean;
}

export interface ThroughputStaleWip {
    p50AgeHours?: number | null;
    p90AgeHours?: number | null;
}

export interface ThroughputEstimateCoverage {
    ratio?: number | null;
    estimatedCount: number;
    unestimatedCount: number;
    backlogSize: number;
    /** Coverage grains read; 0 = no coverage row. Absent from a query-api that predates the field. */
    grainCount?: number | null;
}

/** How backlogSize was found (ops ThroughputBacklogState). */
export type ThroughputBacklogState = "MEASURED" | "STALE" | "NO_ROWS" | "SUPPLIED";

/** How an overlay input was read (ops NewestDayState). NO_ROWS: the read found no row, so the served value 0 is not a measurement. */
export type ThroughputOverlayState = "MEASURED" | "STALE" | "NO_ROWS";

export interface ThroughputForecast {
    forecastId: string;
    computedAt: string;
    teamId: string | null;
    workScopeId?: string | null;
    backlogSize: number;
    backlogState?: ThroughputBacklogState | null;
    /** The oldest newest work-item day the backlog is read from (YYYY-MM-DD); null for NO_ROWS and SUPPLIED. */
    backlogAsOfDay?: string | null;
    historyWeeks: number;
    p50Weeks?: number | null;
    p75Weeks?: number | null;
    p90Weeks?: number | null;
    rollingWindows: ThroughputRollingWindow[];
    primaryRisk: ThroughputRiskOverlay;
    wipCongestion: ThroughputRiskOverlay;
    /** Absent from a query-api that predates the field. */
    wipCongestionState?: ThroughputOverlayState | null;
    staleWip?: ThroughputStaleWip | null;
    estimateCoverage?: ThroughputEstimateCoverage | null;
    reviewBottleneck: ThroughputRiskOverlay;
    /** Absent from a query-api that predates the field. */
    reviewBottleneckState?: ThroughputOverlayState | null;
    incidentLoad: ThroughputRiskOverlay;
    /** Absent from a query-api that predates the field. */
    incidentLoadState?: ThroughputOverlayState | null;
    insufficientHistory: boolean;
}

export interface ThroughputForecastQueryResponse {
    throughputForecast: ThroughputForecast | null;
}

// ==== Operating Review Types ====

export interface OperatingReviewInput {
    /** One team, or null for all teams. Never sent together with `teamIds` (the API refuses it). */
    teamId?: string | null;
    /** Several teams: the API answers the review of these teams together (CHAOS-8516). */
    teamIds?: string[];
    weekStart: string;
}

/**
 * Whether the request's team selection narrows a metric (CHAOS-8516). TEAM = the value follows the
 * selection. ORGANIZATION = the value is the whole organization's, whatever team is selected.
 */
export type OperatingReviewMetricScope = "TEAM" | "ORGANIZATION";

/** "" is served when a side of the comparison has no data (no status is drawn then). */
export type OperatingReviewDeltaStatus = "changed" | "improved" | "worsened" | "unchanged" | "";

export interface OperatingReviewDelta {
    value: number;
    priorValue: number;
    absolute: number;
    percent?: number | null;
    status: OperatingReviewDeltaStatus;
    /**
     * The prior week holds a stored value (CHAOS-8115). False = `priorValue`, `absolute`, `percent`
     * and `status` compare with a 0 placeholder. Absent in an answer of an API before the flag:
     * read it as true.
     */
    hasPriorData?: boolean;
    /** "READ_FAILED" = a read the prior value depends on failed: unavailable, not missing (CHAOS-13977). Null or absent otherwise. */
    degradedReason?: string | null;
}

export interface OperatingReviewMetric {
    key: string;
    label: string;
    value: number;
    unit: string;
    /**
     * The week holds a stored value (CHAOS-8115). False = `value` is a 0 placeholder: "No data",
     * never 0. A stored zero is true with value 0. Absent in an answer of an API before the flag:
     * read it as true.
     */
    hasData?: boolean;
    /** Served per metric; the web keeps no list of keys. Absent in an answer of an API before it. */
    scope?: OperatingReviewMetricScope;
    /** Why a change failure rate has a value or not; null or absent when none is served. */
    rateState?: string | null;
    /** What the change failure rate of the week stands on; null or absent when none is served. */
    changeFailureEvidence?: ChangeFailureEvidenceGraphQL | null;
    /** "READ_FAILED" = a read the value depends on failed: unavailable, not missing (CHAOS-13977). Null or absent otherwise. */
    degradedReason?: string | null;
    delta: OperatingReviewDelta;
}

/**
 * The measure of the investment section and how much of it is sized (CHAOS-9873). ISSUE_SIZE weighs each work
 * unit by its issue size, an unsized unit counts 1; WORK_UNITS counts each unit 1. The three counts are null in
 * WORK_UNITS and null when the week holds no unit: null is "not measured", never 0.
 */
export interface OperatingReviewSizing {
    measure: "WORK_UNITS" | "ISSUE_SIZE";
    sizingCoverage?: number | null;
    unsizedUnitCount?: number | null;
    workUnitCount?: number | null;
}

export interface OperatingReviewSection {
    key: string;
    title: string;
    metrics: OperatingReviewMetric[];
    changed: string[];
    improved: string[];
    worsened: string[];
    /** Served for the investment section only; null or absent when none is served. */
    sizing?: OperatingReviewSizing | null;
}

export interface OperatingReview {
    orgId: string;
    teamId: string | null;
    weekStart: string;
    priorWeekStart: string;
    sections: OperatingReviewSection[];
    recommendations: string[];
    recommendationsEmptyState: string;
}

export interface OperatingReviewQueryResponse {
    operatingReview: OperatingReview;
}

// ==== Work Graph Types ====

export type InvestmentTheme =
    "feature_delivery" | "operational" | "maintenance" | "quality" | "risk";

export type InvestmentSubcategory =
    | "feature_delivery.customer"
    | "feature_delivery.roadmap"
    | "feature_delivery.enablement"
    | "operational.incident_response"
    | "operational.on_call"
    | "operational.support"
    | "maintenance.refactor"
    | "maintenance.upgrade"
    | "maintenance.debt"
    | "quality.testing"
    | "quality.bugfix"
    | "quality.reliability"
    | "risk.security"
    | "risk.compliance"
    | "risk.vulnerability";

export interface InvestmentEvidenceQuote {
    quote: string;
    sourceType: "issue" | "pr" | "commit";
    sourceId: string;
}

export interface WorkUnitInvestmentDistribution {
    workUnitId: string;
    themeDistribution: Partial<Record<InvestmentTheme, number>>;
    subcategoryDistribution: Partial<Record<InvestmentSubcategory, number>>;
    evidenceQuotes: InvestmentEvidenceQuote[];
    uncertainty?: string;
}

import type { WorkGraphNodeType } from "./__generated__/types";
export type { WorkGraphNodeType };

export type WorkGraphEdgeType =
    // Issue-to-issue relationships
    | "BLOCKS"
    | "RELATES"
    | "DUPLICATES"
    | "IS_BLOCKED_BY"
    | "IS_RELATED_TO"
    | "IS_DUPLICATE_OF"
    | "PARENT_OF"
    | "CHILD_OF"
    // Issue-to-PR relationships
    | "REFERENCES"
    | "IMPLEMENTS"
    | "FIXES"
    // PR-to-commit relationships
    | "CONTAINS"
    // Commit-to-file relationships
    | "TOUCHES"
    // Release/feature-flag relationships
    | "INTRODUCED_BY"
    | "CONFIG_CHANGED_BY"
    | "GUARDS"
    | "IMPACTS"
    | "HAS_AI_WORKFLOW"
    | "GENERATES"
    | "HAS_REVIEW_OUTCOME"
    | "DEPLOYS"
    | "LINKED_INCIDENT";

export type WorkGraphProvenance = "NATIVE" | "EXPLICIT_TEXT" | "HEURISTIC";

export interface WorkGraphEdge {
    edgeId: string;
    sourceType: WorkGraphNodeType;
    sourceId: string;
    sourceDisplayName?: string | null;
    targetType: WorkGraphNodeType;
    targetId: string;
    targetDisplayName?: string | null;
    edgeType: WorkGraphEdgeType;
    provenance: WorkGraphProvenance;
    confidence: number;
    evidence: string;
    repoId?: string;
    provider?: string;
    theme?: string | null;
    subcategory?: string | null;
}

export interface WorkGraphEdgeFilterInput {
    repoIds?: string[];
    sourceType?: WorkGraphNodeType;
    targetType?: WorkGraphNodeType;
    edgeType?: WorkGraphEdgeType;
    /**
     * Plural edge-type filter (CHAOS-2442). When set, the backend returns only
     * edges whose type is in this list, applied BEFORE the edge LIMIT — so a
     * narrow slice (e.g. dependency edges) can't be starved by a capped page
     * dominated by other edge types. Keep the singular `edgeType` for callers
     * that only need one type.
     */
    edgeTypes?: WorkGraphEdgeType[];
    nodeId?: string;
    theme?: string;
    subcategory?: string;
    limit?: number;
}

export interface WorkGraphEdgesResult {
    edges: WorkGraphEdge[];
    totalCount: number;
    pageInfo: PageInfo;
    /**
     * Non-null when the result is a fail-safe degraded response. The value
     * `"MEMBERSHIP_NOT_MATERIALIZED"` means theme/subcategory membership data
     * has not yet been built for this org, so a theme filter would otherwise
     * silently return a false-empty graph (CHAOS-2431).
     */
    degradedReason?: string | null;
}

export interface WorkGraphEdgesQueryResponse {
    workGraphEdges: WorkGraphEdgesResult;
}

// ==== Work Graph aggregate queries (CHAOS-2442) ====
//
// Two true server-side aggregates so the Inflow/Outflow and Artifacts tabs no
// longer derive counts from a capped page of edges (which, for reference-heavy
// orgs, was dominated by `references` edges and produced degenerate results).

export interface WorkGraphFlowRow {
    nodeType: WorkGraphNodeType;
    inflow: number;
    outflow: number;
}

export interface WorkGraphFlowResult {
    rows: WorkGraphFlowRow[];
    /** Same fail-safe contract as WorkGraphEdgesResult (CHAOS-2431). */
    degradedReason?: string | null;
}

export interface WorkGraphFlowQueryResponse {
    workGraphFlow: WorkGraphFlowResult;
}

export interface WorkGraphArtifactRow {
    nodeType: WorkGraphNodeType;
    nodeId: string;
    displayName?: string | null;
    degree: number;
    evidence?: string | null;
}

export interface WorkGraphArtifactsResult {
    rows: WorkGraphArtifactRow[];
    /** Same fail-safe contract as WorkGraphEdgesResult (CHAOS-2431). */
    degradedReason?: string | null;
}

export interface WorkGraphArtifactsQueryResponse {
    workGraphArtifacts: WorkGraphArtifactsResult;
}

export type AIWorkflowRootTypeInput = "ISSUE" | "PR" | "WORK_UNIT";

export interface AIWorkflowGraphNode {
    nodeType: string;
    nodeId: string;
}

export interface AIWorkflowGraphEdge {
    edgeId: string;
    sourceType: string;
    sourceId: string;
    targetType: string;
    targetId: string;
    edgeType: string;
    confidence: number;
    source: string;
    evidence: string;
    provider?: string | null;
    repoId?: string | null;
}

export interface AIWorkflowDrilldownResult {
    orgId: string;
    rootType: string;
    rootId: string;
    nodes: AIWorkflowGraphNode[];
    edges: AIWorkflowGraphEdge[];
    partial: boolean;
    dataAvailable: boolean;
}

export interface AIWorkflowDrilldownQueryResponse {
    aiWorkflowDrilldown: AIWorkflowDrilldownResult;
}

// ==== Improve — Experiments Types (CHAOS-2219) ====

export type ExperimentStatus = "suggested" | "active" | "completed" | "abandoned";

/**
 * A process experiment derived from or promoted from an opportunity.
 *
 * v1: all experiments are derived (status="suggested") from
 * OpportunityCard.suggested_experiments at query-time; no persistence table
 * is used.  Fields for owned/tracked experiments (owner, stopCondition,
 * startDate, stopDate, outcome) are included in the schema for v2 promotion.
 *
 * Field names match the GraphQL camelCase response format.
 */
export interface Experiment {
    id: string;
    opportunityId: string;
    hypothesis: string;
    metric: string;
    owner: string;
    stopCondition: string;
    status: ExperimentStatus;
    startDate: string | null;
    stopDate: string | null;
    outcome: string | null;
}

export interface ExperimentsResult {
    items: Experiment[];
    /** True when experiments were derived from live opportunity data. */
    derivedFromOpportunities: boolean;
}

export interface ExperimentsQueryResponse {
    experiments: ExperimentsResult;
}

// CHAOS-7064: GraphQL `home` field response shape. Field names mirror
// HomeResult in schema.graphql exactly (camelCase); the REST-shaped
// equivalent (snake_case, HomeResponse) lives in src/lib/types.ts.
// src/lib/graphql/homeFetchers.ts's toHomeResponse converts between them.

export interface HomeGraphQLFreshnessSource {
    provider: string;
    status: string;
}

export interface HomeGraphQLFreshness {
    lastIngestedAt: string | null;
    latestSuccessfulSyncAt: string | null;
    sources: HomeGraphQLFreshnessSource[];
    coverage: {
        reposCoveredPct: number | null;
        prsLinkedToIssuesPct: number | null;
        issuesWithCycleStatesPct: number | null;
    } | null;
}

export interface HomeGraphQLSparkPoint {
    ts: string;
    value: number | null;
}

export interface HomeGraphQLDelta {
    metric: string;
    label: string;
    value: number;
    unit: string;
    /**
     * The generated type still says `Float!`; the server sends null where the percent is undefined
     * (prior measured 0, current not 0). Widened here, at the web's own boundary type.
     */
    deltaPct: number | null;
    hasData: boolean;
    hasPriorData: boolean;
    /** The prior window's measured value (CHAOS-9817); null when it has none, a stored 0 is 0. Absent: an older API. */
    priorValue?: number | null;
    spark: HomeGraphQLSparkPoint[];
    /** Why a change failure rate has a value or not; null or absent when none is served. */
    rateState?: string | null;
    /** Coverage of the rate, a 0..1 fraction (not a percent); null or absent when none is served. */
    rateCoverage?: number | null;
    /** Served repository-filter flag (null: no repository named). Absent: an older API. */
    repoFilterApplied?: boolean | null;
    /** Repository link state of the metric; null or absent when none is served. */
    repoLinkState?: string | null;
    /** Items per link tier (native, explicit text, heuristic); null or absent when none is served. */
    repoLinkBasis?: HomeGraphQLRepoLinkBasis | null;
    /** Items that link to more than one repository; null or absent when none is served. */
    repoLinkMultiRepoItems?: number | null;
    /** Linked items and items in the window; null or absent when none is served. */
    repoLinkCoverage?: HomeGraphQLRepoLinkCoverage | null;
    /** What the change failure rate stands on; null or absent when none is served. */
    changeFailureEvidence?: ChangeFailureEvidenceGraphQL | null;
}

/** The evidence of a change failure rate (CHAOS-9630): basis, D, K, coverage K / D, reason. */
export interface ChangeFailureEvidenceGraphQL {
    basis?: string | null;
    deployments: number;
    deploymentsWithStatus: number;
    /** K / D, a 0..1 fraction (not a percent); null when there is no deployment. */
    coverage?: number | null;
    unknownReason?: string | null;
}

export interface HomeGraphQLRepoLinkBasis {
    native?: number | null;
    explicitText?: number | null;
    heuristic?: number | null;
}

export interface HomeGraphQLRepoLinkCoverage {
    linkedItems?: number | null;
    itemsInWindow?: number | null;
}

export interface HomeGraphQLReworkThemeAllocation {
    theme: string;
    label: string;
    allocation: number;
    allocationPct: number;
    prsMerged: number;
    churnLoc: number;
    measure: "WORK_UNITS" | "ISSUE_SIZE";
    denominator: number;
    sizingCoverage: number | null;
    unsizedUnitCount: number | null;
    workUnitCount: number | null;
}

export interface HomeGraphQLSummarySentence {
    id: string;
    text: string;
    evidenceLink: string;
}

export interface HomeGraphQLTile {
    title: string;
    subtitle: string;
    link: string;
}

export interface HomeGraphQLTileEntry {
    key: string;
    value: HomeGraphQLTile;
}

export interface HomeGraphQLConstraintEvidence {
    label: string;
    link: string;
}

export interface HomeGraphQLConstraint {
    title: string;
    claim: string;
    evidence: HomeGraphQLConstraintEvidence[];
    experiments: string[];
}

export interface HomeGraphQLEvent {
    ts: string;
    type: string;
    text: string;
    link: string;
}

export interface HomeGraphQLHealthState {
    status: string;
    headline: string;
    summary: string;
    asOf: string | null;
}

export interface HomeGraphQLScopeEntity {
    id: string;
    displayName: string;
}

export interface HomeGraphQLSignalAttributionSourceCount {
    source: string;
    items: number;
    share: number;
}

export interface HomeGraphQLSignalAttributionConfidenceCount {
    confidence: string;
    items: number;
    share: number;
}

export interface HomeGraphQLSignalAttribution {
    items: number;
    sources: HomeGraphQLSignalAttributionSourceCount[];
    confidence: HomeGraphQLSignalAttributionConfidenceCount[];
}

export interface HomeGraphQLSignal {
    id: string;
    title: string;
    metric: string;
    currentValue: string;
    priorValue: string | null;
    delta: string | null;
    direction: string;
    severity: string;
    confidence: string;
    affectedScope: string;
    evidenceCount: number;
    whyItMatters: string;
    recommendedAction: string;
    evidenceRef: string | null;
    category: string;
    scopeEntity: HomeGraphQLScopeEntity | null;
    /** Served coverage (0..1) of the score's inputs; null when no score. Absent: an older API. */
    coverage?: number | null;
    /** Served repository-filter flag. Absent: an older API. */
    repoFilterApplied?: boolean | null;
    driver?: string | null;
    attribution: HomeGraphQLSignalAttribution | null;
}

export interface HomeGraphQLLimitingFactor {
    claim: string;
    whyItMatters: string;
    recommendedAction: string;
    confidence: string;
    evidenceRef: string | null;
}

export interface HomeGraphQLDataConfidence {
    level: string;
    coveragePct: number | null;
    connectedSources: string[];
    missingSources: string[];
    caveats: string[];
}

/** Confidence served for the repositories selected by this Home request. */
export interface HomeGraphQLScopeDataConfidence {
    level: string;
    coveragePct: number | null;
    lastIngestedAt: string | null;
    caveats: string[];
}

export interface HomeGraphQLResult {
    freshness: HomeGraphQLFreshness;
    deltas: HomeGraphQLDelta[];
    reworkThemeAllocation: HomeGraphQLReworkThemeAllocation[];
    summary: HomeGraphQLSummarySentence[];
    tiles: HomeGraphQLTileEntry[];
    constraint: HomeGraphQLConstraint | null;
    events: HomeGraphQLEvent[];
    healthState: HomeGraphQLHealthState;
    signals: HomeGraphQLSignal[];
    limitingFactor: HomeGraphQLLimitingFactor;
    dataConfidence: HomeGraphQLDataConfidence;
    scopeDataConfidence: HomeGraphQLScopeDataConfidence;
    /** Why the named repositories matched nothing; null: none. Absent: an older API. */
    filterEmptyReason?: string | null;
}

export interface HomeQueryResponse {
    home: HomeGraphQLResult;
}
