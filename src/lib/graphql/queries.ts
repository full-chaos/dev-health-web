/**
 * GraphQL query definitions for Investment view.
 *
 * These queries are designed to replicate the data shapes
 * returned by the REST endpoints for feature-flag parity.
 */

// Query for fetching investment breakdown by theme and subcategory
export const INVESTMENT_BREAKDOWN_QUERY = `
query InvestmentBreakdown($orgId: String!, $batch: AnalyticsRequestInput!) {
  analytics(orgId: $orgId, batch: $batch) {
    breakdowns {
      dimension
      measure
      items {
        key
        value
      }
    }
    evidenceQualityDistribution
    evidenceQualityStats {
      mean
      stddev
      total
      bandCounts
      uncategorizedCount
    }
  }
}
`;

// Not sent by web. The ACR service uses these for team/repository scope
// (CHAOS-12698); they live here so the ops wire-parity gate has a live binding.
// Each is the text of the ops registered document of its operation. It is the
// org-level InvestmentBreakdown body plus evidenceQualityStats.sizedUnitCount
// (CHAOS-12999), which the org-level text does not select. The text is written
// out, not derived, so a change to INVESTMENT_BREAKDOWN_QUERY cannot move it.
function scopedInvestmentBreakdownQuery(operationName: string): string {
    return `
query ${operationName}($orgId: String!, $batch: AnalyticsRequestInput!) {
  analytics(orgId: $orgId, batch: $batch) {
    breakdowns {
      dimension
      measure
      items {
        key
        value
      }
    }
    evidenceQualityDistribution
    evidenceQualityStats {
      mean
      stddev
      total
      bandCounts
      uncategorizedCount
      sizedUnitCount
    }
  }
}
`;
}

export const INVESTMENT_BREAKDOWN_TEAM_QUERY =
    scopedInvestmentBreakdownQuery("InvestmentBreakdownTeam");

export const INVESTMENT_BREAKDOWN_REPOSITORY_QUERY = scopedInvestmentBreakdownQuery(
    "InvestmentBreakdownRepository",
);

// CHAOS-13017: the work-item team breakdown ACR serves (batch.useInvestment false), same body.
export const TEAM_WORK_ITEM_BREAKDOWN_QUERY =
    scopedInvestmentBreakdownQuery("TeamWorkItemBreakdown");

// Query for fetching same-dimension flow matrix (team↔team, repo↔repo, work_type↔work_type).
// Backed by analytics.flowMatrix resolver (CHAOS-1289) — returns directional N×N data
// where source and target share a single dimension.
export const FLOW_MATRIX_QUERY = `
query FlowMatrix($orgId: String!, $batch: AnalyticsRequestInput!) {
  analytics(orgId: $orgId, batch: $batch) {
    flowMatrix {
      nodes {
        id
        label
        dimension
        value
      }
      edges {
        source
        target
        value
      }
    }
  }
}
`;

// Query for fetching filter dropdown values (catalog dimension values)
export const CATALOG_VALUES_QUERY = `
query CatalogValues($orgId: String!, $dimension: DimensionInput!) {
  catalog(orgId: $orgId, dimension: $dimension) {
    values {
      value
      count
    }
  }
}
`;

export const BUS_FACTOR_QUERY = `
query BusFactor($orgId: String!, $scope: BusFactorScopeInput = null) {
  busFactor(orgId: $orgId, scope: $scope) {
    orgId
    scope {
      repoId
      teamId
    }
    value
    evidenceSampleCount
    topMaintainers {
      author
      sharePercent
    }
    repos {
      repoId
      repoName
      value
      evidenceSampleCount
      topMaintainers {
        author
        sharePercent
      }
    }
  }
}
`;

export const PR_DETAIL_QUERY = `
query PrDetail($orgId: String!, $id: ID!) {
  pr(orgId: $orgId, id: $id) {
    id
    orgId
    repoId
    repoName
    number
    title
    body
    state
    authorName
    authorEmail
    createdAt
    mergedAt
    closedAt
    headBranch
    baseBranch
    additions
    deletions
    changedFiles
    firstReviewAt
    firstCommentAt
    changesRequestedCount
    reviewsCount
    commentsCount
    reviews {
      reviewId
      reviewer
      state
      submittedAt
    }
    commits {
      hash
      message
      authorName
      authorEmail
      authorWhen
      confidence
      provenance
      evidence
    }
    linkedIssues {
      workItemId
      confidence
      provenance
      evidence
    }
  }
}
`;

// Compounding Risk surface (CHAOS-1642)
//
// Reads from compounding_risk_daily (CHAOS-1641). Every field carries enough
// audit data (weights, thresholds, raw inputs, normalized components) that the
// UI can render the score's full provenance without a second roundtrip.
export const COMPOUNDING_RISK_QUERY = `
query CompoundingRisk(
  $orgId: String!,
  $filter: CompoundingRiskFilterInput = null
) {
  compoundingRisk(orgId: $orgId, filter: $filter) {
    orgId
    breakout
    generatedAt
    rows {
      day
      scope
      scopeId
      scopeLabel
      score
      coverage
      severity
      computedAt
      components {
        churnNorm
        complexityNorm
        ownershipNorm
        reviewNorm
        reworkChurn
        complexityDelta
        ownershipGini
        singleOwnerRatio
        reviewLatencyP90h
        mergedPrs30d
        reviewedPrs30d
        reviewShare30d
      }
      weights {
        churn
        complexity
        ownership
        review
      }
      thresholds {
        elevated
        high
      }
    }
    trend {
      day
      score
      severity
    }
  }
}
`;

// Combined query for investment view (breakdowns + sankey)
export const INVESTMENT_FULL_QUERY = `
query InvestmentFull($orgId: String!, $batch: AnalyticsRequestInput!) {
  analytics(orgId: $orgId, batch: $batch) {
    breakdowns {
      dimension
      measure
      items {
        key
        value
      }
    }
    sankey {
      nodes {
        id
        label
        dimension
        value
      }
      edges {
        source
        target
        value
      }
      coverage {
        teamCoverage
        repoCoverage
        sizingCoverage
        unsizedUnitCount
      }
      unit
    }
  }
}
`;

// Served persisted evidence-quality means for the Evidence drilldown groups.
// The batch includes one minimal breakdown solely because the Analytics contract
// takes the quality window from its first breakdown date range.
export const INVESTMENT_EVIDENCE_QUALITY_QUERY = `
query InvestmentEvidenceQuality($orgId: String!, $batch: AnalyticsRequestInput!) {
  analytics(orgId: $orgId, batch: $batch) {
    evidenceQualityByGroup {
      key
      label
      mean
      total
    }
  }
}
`;

// ==== Capacity Planning Queries ====

// Query for on-demand capacity forecast computation
export const CAPACITY_FORECAST_QUERY = `
query CapacityForecast($orgId: String!, $input: CapacityForecastInput) {
  capacityForecast(orgId: $orgId, input: $input) {
    forecastId
    computedAt
    teamId
    workScopeId
    backlogSize
    targetItems
    targetDate
    p50Date
    p85Date
    p95Date
    p50Days
    p85Days
    p95Days
    p50Items
    p85Items
    p95Items
    throughputMean
    throughputStddev
    historyDays
    insufficientHistory
    highVariance
    completionDistribution {
      runs
      unfinishedRuns
      horizonDays
      days {
        value
        count
        cumulativeShare
      }
      items {
        value
        count
        cumulativeShare
      }
    }
  }
}
`;

export const THROUGHPUT_FORECAST_QUERY = `
query ThroughputForecast($orgId: String!, $input: ThroughputForecastInput!) {
  throughputForecast(orgId: $orgId, input: $input) {
    forecastId
    computedAt
    teamId
    workScopeId
    backlogSize
    backlogState
    backlogAsOfDay
    degradedReason
    historyWeeks
    p50Weeks
    p75Weeks
    p90Weeks
    insufficientHistory
    rollingWindows {
      windowWeeks
      meanWeeklyThroughput
      sampleCount
      insufficientHistory
    }
    primaryRisk {
      kind
      score
      label
      value
      threshold
      active
    }
    wipCongestion {
      kind
      score
      label
      value
      threshold
      active
    }
    wipCongestionState
    wipCongestionAsOfDay
    wipCongestionGrainCount
    staleWip {
      p50AgeHours
      p90AgeHours
      state
      asOfDay
      grainCount
    }
    estimateCoverage {
      ratio
      estimatedCount
      unestimatedCount
      backlogSize
      grainCount
      state
      asOfDay
    }
    reviewBottleneck {
      kind
      score
      label
      value
      threshold
      active
    }
    reviewBottleneckState
    incidentLoad {
      kind
      score
      label
      value
      threshold
      active
    }
    incidentLoadState
  }
}
`;

// Per-team completion-distribution read (CHAOS-8598); text must match the ops-registered document.
export const CAPACITY_COMPLETION_DISTRIBUTION_QUERY = `
query CapacityCompletionDistribution($orgId: String!, $input: CapacityForecastInput) {
  capacityForecast(orgId: $orgId, input: $input) {
    completionDistribution {
      days { value count }
      items { value count }
    }
  }
}
`;

// Org source-health read (CHAOS-8906); text must match the ops-registered document. The web does not call it.
export const SOURCE_HEALTH_QUERY = `
query SourceHealth($orgId: String!) {
  sourceHealth(orgId: $orgId) {
    provider
    scope
    lastSyncAt
    lastFailure {
      occurredAt
      stage
    }
  }
}
`;

// Query for listing persisted capacity forecasts
export const CAPACITY_FORECASTS_QUERY = `
query CapacityForecasts($orgId: String!, $filters: CapacityForecastFilterInput) {
  capacityForecasts(orgId: $orgId, filters: $filters) {
    edges {
      node {
        forecastId
        computedAt
        teamId
        workScopeId
        backlogSize
        targetItems
        targetDate
        p50Date
        p85Date
        p95Date
        p50Days
        p85Days
        p95Days
        p50Items
        p85Items
        p95Items
        throughputMean
        throughputStddev
        historyDays
        insufficientHistory
        highVariance
      }
      cursor
    }
    pageInfo {
      hasNextPage
      hasPreviousPage
      startCursor
      endCursor
    }
    totalCount
  }
}
`;

// ==== Operating Review Queries ====

export const OPERATING_REVIEW_QUERY = `
query OperatingReview($orgId: String!, $input: OperatingReviewInput!) {
  operatingReview(orgId: $orgId, input: $input) {
    orgId
    teamId
    weekStart
    priorWeekStart
    sections {
      key
      title
      changed
      improved
      worsened
      sizing {
        measure
        sizingCoverage
        unsizedUnitCount
        workUnitCount
      }
      metrics {
        key
        label
        value
        unit
        hasData
        scope
        rateState
        changeFailureEvidence {
          basis
          deployments
          deploymentsWithStatus
          coverage
          unknownReason
        }
        degradedReason
        delta {
          value
          priorValue
          absolute
          percent
          status
          hasPriorData
          degradedReason
        }
      }
    }
    recommendations
    recommendationsEmptyState
  }
}
`;

export const WORK_GRAPH_EDGES_QUERY = `
query WorkGraphEdges($orgId: String!, $filters: WorkGraphEdgeFilterInput) {
  workGraphEdges(orgId: $orgId, filters: $filters) {
    edges {
      edgeId
      sourceType
      sourceId
      sourceDisplayName
      targetType
      targetId
      targetDisplayName
      edgeType
      provenance
      confidence
      evidence
      repoId
      provider
      theme
      subcategory
    }
    totalCount
    pageInfo {
      hasNextPage
      hasPreviousPage
      startCursor
      endCursor
    }
    degradedReason
  }
}
`;

// Server-side inflow/outflow aggregate per node type (CHAOS-2442). Replaces the
// client-side derivation that the Inflow/Outflow tab previously computed from a
// capped page of edges.
export const WORK_GRAPH_FLOW_QUERY = `
query WorkGraphFlow($orgId: String!, $filters: WorkGraphEdgeFilterInput) {
  workGraphFlow(orgId: $orgId, filters: $filters) {
    rows {
      nodeType
      inflow
      outflow
    }
    degradedReason
  }
}
`;

// Server-side artifact ranking by node degree (CHAOS-2442). Replaces the
// client-side degree count the Artifacts tab previously derived from edges.
export const WORK_GRAPH_ARTIFACTS_QUERY = `
query WorkGraphArtifacts($orgId: String!, $filters: WorkGraphEdgeFilterInput) {
  workGraphArtifacts(orgId: $orgId, filters: $filters) {
    rows {
      nodeType
      nodeId
      displayName
      degree
      evidence
    }
    degradedReason
  }
}
`;

// ==== Security Alert Queries ====

export const SECURITY_OVERVIEW_QUERY = `
query SecurityOverview($orgId: String!, $filters: SecurityAlertFilterInput) {
  securityOverview(orgId: $orgId, filters: $filters) {
    kpis {
      openTotal
      critical
      high
      meanDaysToFix30d
      openDelta30d
    }
    severityBreakdown {
      severity
      count
    }
    topRepos {
      repoId
      repoName
      repoUrl
      count
    }
    trend {
      day
      opened
      fixed
    }
  }
}
`;

// ==== AI Workflow Analytics Queries ====

export const AI_IMPACT_SUMMARY_QUERY = `
query AIImpactSummary($orgId: String!, $dateRange: AIDateRangeInput!, $scope: AIScopeInput) {
  aiImpactSummary(orgId: $orgId, dateRange: $dateRange, scope: $scope) {
    orgId
    startDate
    endDate
    totalPrs
    aiAssistedPrs
    agentCreatedPrs
    humanPrs
    unknownPrs
    aiAssistedPrRatio
    dataAvailable
    computedAt
    byBucket {
      bucket
      prsTotal
      prsMerged
      aiAssistedPrRatio
      agentCreatedPrCount
      cycleTimeAvgHours
      aiCycleTimeDeltaHours
      aiReviewAmplification
      reworkDragRate
      revertRate
      incidentDragRate
      testGapRate
      leverage {
        prsComponent
        cycleTimeComponent
        reviewComponent
        reworkComponent
        testComponent
        incidentComponent
      }
    }
    daily {
      bucket
      prsTotal
      prsMerged
      cycleTimeAvgHours
      reviewsPerPr
      changesRequestedPerPr
      reworkPrs
      reworkRate
      revertPrs
      revertRate
      incidentsCount
      incidentRate
      testGapPrs
      testGapRate
      day
    }
    repoBreakdown {
      scopeId
      scopeLabel
      aiPrsTotal
      aiAssistedPrRatio
      reworkRateDelta
    }
    teamBreakdown {
      scopeId
      scopeLabel
      aiPrsTotal
      aiAssistedPrRatio
      reworkRateDelta
    }
  }
}
`;

export const AI_COMPARISON_QUERY = `
query AIComparison($orgId: String!, $dateRange: AIDateRangeInput!, $scope: AIScopeInput) {
  aiComparison(orgId: $orgId, dateRange: $dateRange, scope: $scope) {
    orgId
    startDate
    endDate
    dataAvailable
    aiSide {
      bucket
      prsTotal
      prsMerged
      cycleTimeAvgHours
      reviewsPerPr
      reworkRate
      revertRate
      testGapRate
      incidentRate
    }
    baselineSide {
      bucket
      prsTotal
      prsMerged
      cycleTimeAvgHours
      reviewsPerPr
      reworkRate
      revertRate
      testGapRate
      incidentRate
    }
    delta {
      cycleTimeDeltaHours
      reviewsPerPrDelta
      reworkRateDelta
      revertRateDelta
      testGapRateDelta
      incidentRateDelta
    }
  }
}
`;

export const AI_OPPORTUNITIES_QUERY = `
query AIOpportunities($orgId: String!, $scope: AIScopeInput, $limit: Int! = 5) {
  aiOpportunities(orgId: $orgId, scope: $scope, limit: $limit) {
    orgId
    detectorReady
    recommendations {
      opportunityId
      kind
      repoId
      repoName
      teamId
      teamName
      title
      rationale
      score
      evidenceRefs
      workGraphDrilldowns {
        rootType
        rootId
        label
      }
    }
  }
}
`;

export const IMPROVE_OPPORTUNITIES_QUERY = `
query ImproveOpportunities($scope: AIScopeInput, $limit: Int! = 10, $windowDays: Int! = 30) {
  improveOpportunities(scope: $scope, limit: $limit, windowDays: $windowDays) {
    orgId
    detectorReady
    totalCount
    opportunities {
      opportunityId
      kind
      entityType
      entityId
      title
      rationale
      score
      severity
      evidenceRefs
      recommendedAction
      value
      threshold
      unit
      thresholdDirection
      entityDisplayName
    }
  }
}
`;

export const AI_WORKFLOW_DRILLDOWN_QUERY = `
query AIWorkflowDrilldown($orgId: String!, $rootType: AIWorkflowRootTypeInput!, $rootId: String!, $depth: Int! = 3, $limit: Int! = 100) {
  aiWorkflowDrilldown(orgId: $orgId, rootType: $rootType, rootId: $rootId, depth: $depth, limit: $limit) {
    orgId
    rootType
    rootId
    partial
    dataAvailable
    nodes {
      nodeType
      nodeId
      displayName
      nameExpected
    }
    edges {
      edgeId
      sourceType
      sourceId
      targetType
      targetId
      edgeType
      confidence
      source
      evidence
      provider
      repoId
    }
  }
}
`;

export const SECURITY_ALERTS_QUERY = `
query SecurityAlerts($orgId: String!, $filters: SecurityAlertFilterInput, $pagination: SecurityPaginationInput) {
  securityAlerts(orgId: $orgId, filters: $filters, pagination: $pagination) {
    edges {
      node {
        alertId
        repoId
        repoName
        repoUrl
        source
        severity
        state
        packageName
        cveId
        url
        title
        description
        createdAt
        fixedAt
        dismissedAt
      }
      cursor
    }
    totalCount
    pageInfo {
      hasNextPage
      hasPreviousPage
      startCursor
      endCursor
    }
  }
}
`;

// ---------------------------------------------------------------------------
// AI review-load and risk diagnostic views (CHAOS-1585)
// ---------------------------------------------------------------------------

export const AI_REVIEW_LOAD_QUERY = `
query AIReviewLoad($orgId: String!, $dateRange: AIDateRangeInput!, $scope: AIScopeInput) {
  aiReviewLoad(orgId: $orgId, dateRange: $dateRange, scope: $scope) {
    orgId
    startDate
    endDate
    dataAvailable
    byBucket {
      bucket
      prsTotal
      reviewsTotal
      reviewsPerPr
      changesRequestedPerPr
      reviewAmplification
      postFirstReviewPushesCount
      postFirstReviewPushesPerPr
      pickupLatencyHours
      reviewCommentsPerLoc
    }
    daily {
      bucket
      prsTotal
      reviewsTotal
      reviewsPerPr
      changesRequestedPerPr
      reviewAmplification
      postFirstReviewPushesCount
      postFirstReviewPushesPerPr
      pickupLatencyHours
      reviewCommentsPerLoc
      day
    }
    reviewerConcentration {
      dataAvailable
      reviewerCount
      reviewerGini
    }
    missingStates {
      key
      title
      guidance
    }
  }
  aiComparison(orgId: $orgId, dateRange: $dateRange, scope: $scope) {
    orgId
    startDate
    endDate
    dataAvailable
    aiSide {
      bucket
      prsTotal
      prsMerged
      cycleTimeAvgHours
      reviewsPerPr
      reworkRate
      revertRate
      testGapRate
      incidentRate
    }
    baselineSide {
      bucket
      prsTotal
      prsMerged
      cycleTimeAvgHours
      reviewsPerPr
      reworkRate
      revertRate
      testGapRate
      incidentRate
    }
    delta {
      cycleTimeDeltaHours
      reviewsPerPrDelta
      reworkRateDelta
      revertRateDelta
      testGapRateDelta
      incidentRateDelta
    }
  }
}
`;

export const AI_RISK_BREAKDOWN_QUERY = `
query AIRiskBreakdown($orgId: String!, $dateRange: AIDateRangeInput!, $scope: AIScopeInput) {
  aiRiskBreakdown(orgId: $orgId, dateRange: $dateRange, scope: $scope) {
    orgId
    startDate
    endDate
    dataAvailable
    byBucket {
      bucket
      prsTotal
      reworkPrs
      reworkRate
      revertPrs
      revertRate
      testGapPrs
      testGapRate
      incidentsCount
      incidentRate
    }
    hotspotOverlap {
      bucket
      prsTotal
      prsTouchingHotspots
      hotspotOverlapRate
      avgHotspotRiskScore
    }
    complexityOverlap {
      bucket
      prsTotal
      prsTouchingHighComplexity
      complexityOverlapRate
    }
    missingStates {
      key
      title
      guidance
    }
  }
  aiComparison(orgId: $orgId, dateRange: $dateRange, scope: $scope) {
    orgId
    startDate
    endDate
    dataAvailable
    aiSide {
      bucket
      prsTotal
      prsMerged
      cycleTimeAvgHours
      reviewsPerPr
      reworkRate
      revertRate
      testGapRate
      incidentRate
    }
    baselineSide {
      bucket
      prsTotal
      prsMerged
      cycleTimeAvgHours
      reviewsPerPr
      reworkRate
      revertRate
      testGapRate
      incidentRate
    }
    delta {
      cycleTimeDeltaHours
      reviewsPerPrDelta
      reworkRateDelta
      revertRateDelta
      testGapRateDelta
      incidentRateDelta
    }
  }
}
`;

export const AI_GOVERNANCE_SUMMARY_QUERY = `
query AIGovernanceSummary($orgId: String!, $dateRange: AIDateRangeInput!, $scope: AIScopeInput, $violationLimit: Int! = 50) {
  aiGovernanceSummary(orgId: $orgId, dateRange: $dateRange, scope: $scope, violationLimit: $violationLimit) {
    orgId
    startDate
    endDate
    dataAvailable
    recentViolations {
      ruleId
      severity
      subjectType
      subjectId
      teamId
      repoId
      observedAt
      evidence
      repoName
      teamName
      subjectTitle
      ruleName
    }
  }
}
`;

// ---------------------------------------------------------------------------
// AI-attributed PR drilldown selector (CHAOS-1738/1739)
// ---------------------------------------------------------------------------

export const AI_ATTRIBUTED_PRS_QUERY = `
query AIAttributedPrs($orgId: String!, $dateRange: AIDateRangeInput!, $scope: AIScopeInput, $limit: Int! = 50, $offset: Int! = 0) {
  aiAttributedPrs(orgId: $orgId, dateRange: $dateRange, scope: $scope, limit: $limit, offset: $offset) {
    orgId
    startDate
    endDate
    total
    hasMore
    dataAvailable
    rows {
      repoId
      repoName
      number
      title
      kind
      workType
      teamId
      mergedAt
    }
  }
}
`;

// ---------------------------------------------------------------------------
// AI attribution overview -- mix + provenance evidence (CHAOS-2744)
// ---------------------------------------------------------------------------

export const AI_ATTRIBUTION_OVERVIEW_QUERY = `
query AIAttributionOverview($orgId: String!, $dateRange: AIDateRangeInput!, $scope: AIAttributionScopeInput, $limit: Int! = 50, $offset: Int! = 0) {
  aiAttributionOverview(orgId: $orgId, dateRange: $dateRange, scope: $scope, limit: $limit, offset: $offset) {
    orgId
    startDate
    endDate
    mix {
      kind
      count
      share
    }
    totalAttributed
    hasMore
    dataAvailable
    rows {
      subjectType
      subjectId
      repoId
      provider
      kind
      source
      confidence
      actor
      evidence
      observedAt
      teamId
      repoName
      teamName
      subjectTitle
    }
  }
}
`;

// ==== Complexity Queries (CHAOS-1745) ====

// Query for complexity timeseries — repo-level cyclomatic complexity over time.
// Backed by repo_complexity_daily (CHAOS-1756).
export const COMPLEXITY_TIMESERIES_QUERY = `
query ComplexityTimeseries($input: ComplexityTimeseriesInput!) {
  complexityTimeseries(input: $input) {
    points {
      date
      scopeId
      scopeName
      locTotal
      cyclomaticPerKloc
      cyclomaticTotal
      cyclomaticAvg
      highComplexityFunctions
      veryHighComplexityFunctions
    }
    totalScope
  }
}
`;

// Query for file hotspots — top N files ranked by risk_score (churn × complexity).
// Backed by file_hotspot_daily (CHAOS-1756).
export const HOTSPOTS_QUERY = `
query Hotspots($input: HotspotsInput!) {
  hotspots(input: $input) {
    rows {
      filePath
      repoId
      repoName
      churnLoc30d
      churnCommits30d
      cyclomaticTotal
      cyclomaticAvg
      blameConcentration
      riskScore
      evidenceUrl
    }
    repos {
      repoId
      repoName
      topFilePath
      topRiskScore
      evidenceUrl
    }
  }
}
`;

// ==== Cognitive Load Queries (CHAOS-2077) ====

// Daily cognitive-load signals: PR interruption load, context spread, review request load,
// after-hours and weekend commit ratios. Backed by user_metrics_daily and team_metrics_daily.
export const COGNITIVE_LOAD_QUERY = `
query CognitiveLoad($input: CognitiveLoadInput!) {
  cognitiveLoad(input: $input) {
    orgId
    teamId
    totalDays
    signals {
      day
      prInterruptionLoad
      contextSpreadCount
      reviewRequestLoad
      developerState
      afterHoursCommitRatio
      weekendCommitRatio
    }
  }
}
`;

// ==== Review Edges Queries (CHAOS-2077) ====

// Reviewer→author collaboration edges from review_edges_daily.
// Used by the Work-Graph "Review Network" tab.
// CHAOS-8485: it asks for the served display name and the served key of each person, and NOT for
// `reviewer` / `author` (the stored identities, which can be e-mail addresses).
export const REVIEW_EDGES_QUERY = `
query ReviewEdges($input: ReviewEdgesInput!) {
  reviewEdges(input: $input) {
    edges {
      reviewerKey
      authorKey
      reviewerName
      authorName
      reviewsCount
      day
      repoId
    }
    totalCount
  }
}
`;

// ==== Improve — Experiments Query (CHAOS-2219) ====

// Derived experiments promoted from OpportunityCard.suggested_experiments.
// v1: status is always "suggested"; no persistence table — computed at query-time.
export const EXPERIMENTS_QUERY = `
query Experiments($orgId: String!, $filters: FilterInput) {
  experiments(orgId: $orgId, filters: $filters) {
    items {
      id
      opportunityId
      hypothesis
      metric
      owner
      stopCondition
      status
      startDate
      stopDate
      outcome
    }
    derivedFromOpportunities
  }
}
`;

// Backend-computed team attribution provenance for work items (CHAOS-2608 / CS7).
// Team attribution is derived BACKEND-ONLY (ClickHouse system-of-record). The web
// layer is render-only — it surfaces `source`/`confidence` provenance and NEVER
// recomputes a repo->team or item->team mapping client-side.
export const WORK_UNIT_TEAM_ATTRIBUTIONS_QUERY = `
query WorkUnitTeamAttributions($orgId: String!, $workUnitIds: [String!], $teamId: String) {
  workUnitTeamAttributions(orgId: $orgId, workUnitIds: $workUnitIds, teamId: $teamId) {
    workUnitId
    teamId
    teamName
    source
    confidence
    isPrimary
    memberCount
    evidence
  }
}
`;

// CHAOS-7064 (CHAOS-6084 / CHAOS-7070). The web home/cockpit payload,
// GraphQL-served. Field selection covers every HomeResult field so the
// REST /api/v1/home payload can be reconstructed from it 1:1 (see
// src/lib/graphql/homeFetchers.ts's toHomeResponse transform). Source of
// truth for the query-api registeredHomeDocument once this document is
// live — never hand-copy this text into the Go const.
export const HOME_QUERY = `
query Home($orgId: String!, $filters: FilterInput, $window: HomeWindowInput) {
  home(orgId: $orgId, filters: $filters, window: $window) {
    freshness {
      lastIngestedAt
      latestSuccessfulSyncAt
      sources {
        provider
        status
      }
      coverage {
        reposCoveredPct
        prsLinkedToIssuesPct
        issuesWithCycleStatesPct
      }
    }
    deltas {
      metric
      label
      value
      unit
      deltaPct
      hasData
      hasPriorData
      priorValue
      spark {
        ts
        value
      }
      rateState
      rateCoverage
      repoFilterApplied
      repoLinkState
      repoLinkBasis {
        native
        explicitText
        heuristic
      }
      repoLinkMultiRepoItems
      repoLinkCoverage {
        linkedItems
        itemsInWindow
      }
      changeFailureEvidence {
        basis
        deployments
        deploymentsWithStatus
        coverage
        unknownReason
      }
    }
    reworkThemeAllocation {
      theme
      label
      allocation
      allocationPct
      prsMerged
      churnLoc
      measure
      denominator
      sizingCoverage
      unsizedUnitCount
      workUnitCount
    }
    summary {
      id
      text
      evidenceLink
    }
    tiles {
      key
      value {
        title
        subtitle
        link
      }
    }
    constraint {
      title
      claim
      evidence {
        label
        link
      }
      experiments
    }
    events {
      ts
      type
      text
      link
    }
    healthState {
      status
      headline
      summary
      asOf
    }
    signals {
      id
      title
      metric
      currentValue
      priorValue
      delta
      direction
      severity
      confidence
      affectedScope
      evidenceCount
      whyItMatters
      recommendedAction
      evidenceRef
      category
      scopeEntity {
        id
        displayName
      }
      coverage
      repoFilterApplied
      driver
      attribution {
        items
        sources {
          source
          items
          share
        }
        confidence {
          confidence
          items
          share
        }
      }
    }
    limitingFactor {
      claim
      whyItMatters
      recommendedAction
      confidence
      evidenceRef
    }
    dataConfidence {
      level
      coveragePct
      connectedSources
      missingSources
      caveats
    }
    scopeDataConfidence {
      level
      coveragePct
      lastIngestedAt
      caveats
    }
    filterEmptyReason
  }
}
`;

// Backend-computed team attribution provenance for individual work ITEMS
// (issues/PRs), keyed by work_item_id — a DISJOINT id space from work UNIT
// ids (see WORK_UNIT_TEAM_ATTRIBUTIONS_QUERY above). Team attribution is
// derived BACKEND-ONLY (ClickHouse system-of-record); the web layer is
// render-only. CHAOS-7069 (CHAOS-6084 split): typed query + hook only — no
// web view consumes this yet (typed query + hook only; no new UI).
export const WORK_ITEM_TEAM_ATTRIBUTIONS_QUERY = `
query WorkItemTeamAttributions($orgId: String!, $workItemIds: [String!], $teamId: String) {
  workItemTeamAttributions(orgId: $orgId, workItemIds: $workItemIds, teamId: $teamId) {
    workItemId
    provider
    teamId
    teamName
    source
    confidence
    isPrimary
    evidence
  }
}
`;

// Backend-computed rule-based recommendations for a team + rolling window.
// CHAOS-7068 (CHAOS-6084 split): typed query + hook only — no web view
// consumes this yet (no new UI). Distinct from
// OperatingReview.recommendations (plain strings) and ImproveOpportunity
// (REST-backed, unrelated shape).
export const RECOMMENDATIONS_QUERY = `
query Recommendations($orgId: String!, $team: ID!, $window: WindowInput!) {
  recommendations(orgId: $orgId, team: $team, window: $window) {
    ruleId
    teamId
    orgId
    computedAt
    windowStart
    windowEnd
    severity
    title
    rationale
    successCriterion
    evidence {
      teamId
      metricTable
      windowStart
      windowEnd
      field
      value
    }
  }
}
`;
