import { AuthErrors } from "@/lib/constants/errors";
import { auth } from "@/lib/auth";
import { graphqlFetch } from "@/lib/graphql/urqlClient";
import {
    AnalyticsRequestInput,
    AnalyticsResult,
    CoverageAnalyticsResult,
    CoverageAnalyticsResultSchema,
} from "@/lib/graphql/schemas/analytics";
import { logger } from "@/lib/logger";
import {
    CoverageBaselinesSchema,
    ScopeCoverageBaselineSchema,
    type CoverageBaselinesState,
    type ScopeCoverageBaselineState,
} from "./coverageBaselines";
import { JobFailuresResultSchema, type JobFailuresState } from "./jobFailures";
import { TestWindowResultSchema, type TestWindowState } from "./testWindow";
import {
    TESTOPS_PIPELINE_QUERY,
    TESTOPS_COVERAGE_BASELINES_QUERY,
    TESTOPS_COVERAGE_QUERY,
    TESTOPS_COVERAGE_SCOPE_BASELINE_QUERY,
    TESTOPS_JOB_FAILURES_QUERY,
    TESTOPS_RISK_QUERY,
    TESTOPS_TEST_WINDOW_QUERY,
} from "./queries";
import { mapRiskMetricsPayload, type RiskMetricsResult } from "./risk-metrics";
import { TestOpsData } from "./types";
import { buildPipelineRunCounts, hasRunCountsData, type PipelineRunCountsState } from "./runCounts";
import {
    SAMPLE_PIPELINES_DATA,
    SAMPLE_PIPELINE_RUN_COUNTS,
    SAMPLE_TESTS_DATA,
    SAMPLE_COVERAGE_BASELINES,
    SAMPLE_COVERAGE_DATA,
    SAMPLE_COVERAGE_SCOPE_BASELINE,
    SAMPLE_JOB_FAILURES_DATA,
    SAMPLE_RISK_DATA,
    SAMPLE_TEST_WINDOW,
} from "./sample-data";

const EMPTY_ANALYTICS: AnalyticsResult = { timeseries: [], breakdowns: [] };

export type CoverageMetricsResult = CoverageAnalyticsResult & { fetchFailed?: boolean };

// Duration measures whose backend buckets are stored in seconds. Sample data is
// already in minutes, so this normalisation is applied only in real (non-test) mode.
const DURATION_MEASURES_SECONDS = new Set([
    "PIPELINE_DURATION_P95",
    "PIPELINE_QUEUE_TIME",
    "TEST_SUITE_DURATION_P95",
]);

/**
 * Converts duration-measure bucket values from seconds to minutes.
 * All other measures are passed through unchanged.
 * Safe to call with empty / partial results.
 */
export function normalizeAnalyticsDurations(result: AnalyticsResult): AnalyticsResult {
    return {
        ...result,
        timeseries: result.timeseries.map((series) =>
            DURATION_MEASURES_SECONDS.has(series.measure)
                ? {
                      ...series,
                      buckets: series.buckets.map((b) => ({
                          ...b,
                          // A null bucket (no data) stays null, never null / 60 = 0 minutes.
                          value: b.value === null ? null : b.value / 60,
                      })),
                  }
                : series,
        ),
    };
}

// CHAOS-8272: no session/no org_id must REJECT, never synthesize a tenant
// identity (same idiom as src/lib/feature-flags/fetchers.ts).
async function resolveOrgId(orgId?: string): Promise<string> {
    if (orgId) return orgId;
    const session = await auth();
    const sessionOrgId = session?.user?.org_id as string | undefined;
    if (!sessionOrgId) {
        throw new Error(AuthErrors.OrgIdRequiredFromSession);
    }
    return sessionOrgId;
}

export async function fetchTestOpsData(
    batch: AnalyticsRequestInput,
    isTestMode: boolean = false,
    orgIdOverride?: string,
): Promise<TestOpsData> {
    if (isTestMode) {
        return {
            pipelines: SAMPLE_PIPELINES_DATA,
            tests: SAMPLE_TESTS_DATA,
            coverage: SAMPLE_COVERAGE_DATA,
        };
    }
    const orgId = await resolveOrgId(orgIdOverride);

    try {
        const [pipelinesRes, coverageRes] = await Promise.all([
            graphqlFetch<{ analytics: AnalyticsResult }>(TESTOPS_PIPELINE_QUERY, {
                orgId,
                batch,
            }),
            graphqlFetch<{ analytics: AnalyticsResult }>(TESTOPS_COVERAGE_QUERY, {
                orgId,
                batch,
            }),
        ]);

        // Normalise duration measures from seconds (backend) to minutes so that
        // the display layer (formatMetricValue with unit "m") can label without
        // converting. Sample data is already in minutes and is NOT passed here.
        const analytics = normalizeAnalyticsDurations(pipelinesRes.analytics);
        // The TestOpsPipeline answer serves every measure of the batch with its scope, the ORG series
        // included; the tests read it too.
        return {
            pipelines: analytics,
            tests: analytics,
            coverage: coverageRes.analytics,
        };
    } catch (error) {
        logger.error({ err: error }, "Failed to fetch TestOps data");
        return {
            pipelines: EMPTY_ANALYTICS,
            tests: EMPTY_ANALYTICS,
            coverage: EMPTY_ANALYTICS,
            fetchFailed: true,
        };
    }
}

/**
 * The run counts of the Pipelines tab, in a read of their own: the API serves these measures only
 * after its roll, and a refusal must not fail the rest of the page. It sends the registered
 * TestOpsPipeline document with the count measures in the variables. Any failure, and an answer
 * with no count series, is `{ unavailable: true }` (no counts line), never a count of 0.
 */
export async function fetchPipelineRunCounts(
    batch: AnalyticsRequestInput,
    isTestMode: boolean = false,
    orgIdOverride?: string,
): Promise<PipelineRunCountsState> {
    if (isTestMode) {
        return { counts: buildPipelineRunCounts(SAMPLE_PIPELINE_RUN_COUNTS.timeseries) };
    }
    try {
        const orgId = await resolveOrgId(orgIdOverride);
        const res = await graphqlFetch<{ analytics: AnalyticsResult }>(TESTOPS_PIPELINE_QUERY, {
            orgId,
            batch,
        });
        const timeseries = res.analytics?.timeseries ?? [];
        if (!hasRunCountsData(timeseries)) return { unavailable: true };
        return { counts: buildPipelineRunCounts(timeseries) };
    } catch (error) {
        logger.error({ err: error }, "Failed to fetch pipeline run counts");
        return { unavailable: true };
    }
}

export async function fetchCoverageMetrics(
    batch: AnalyticsRequestInput,
    isTestMode: boolean = false,
    orgIdOverride?: string,
): Promise<CoverageMetricsResult> {
    if (isTestMode) {
        return SAMPLE_COVERAGE_DATA;
    }

    const orgId = await resolveOrgId(orgIdOverride);
    try {
        const res = await graphqlFetch<{ analytics: AnalyticsResult }>(TESTOPS_COVERAGE_QUERY, {
            orgId,
            batch,
        });
        // A breakdown item value can be null (not reported); it must not fail the whole answer.
        const parsed = CoverageAnalyticsResultSchema.safeParse(res.analytics);
        if (!parsed.success) {
            logger.error(
                { err: parsed.error },
                "Coverage analytics failed schema validation; returning empty result",
            );
            return { ...EMPTY_ANALYTICS, fetchFailed: true };
        }
        return parsed.data;
    } catch (error) {
        logger.error({ err: error }, "Failed to fetch coverage metrics");
        return { ...EMPTY_ANALYTICS, fetchFailed: true };
    }
}

/** The scope of `testopsRisk`: the repositories, and the repositories these teams own. Unset = the organization. */
export type RiskScope = { repoIds?: string[]; teamIds?: string[] };

export async function fetchRiskMetrics(
    batch: AnalyticsRequestInput,
    isTestMode: boolean = false,
    orgIdOverride?: string,
    scope: RiskScope = {},
): Promise<RiskMetricsResult | null> {
    if (isTestMode) {
        return SAMPLE_RISK_DATA;
    }

    const orgId = await resolveOrgId(orgIdOverride);
    try {
        const dateRange = batch.timeseries[0]?.dateRange ?? batch.breakdowns[0]?.dateRange;
        if (!dateRange) {
            logger.error("Risk metrics request requires a date range");
            return null;
        }

        const res = await graphqlFetch<{ testopsRisk: unknown }>(TESTOPS_RISK_QUERY, {
            orgId,
            input: {
                ...dateRange,
                // A scope is sent only when it is set: an empty list would narrow to nothing.
                ...(scope.repoIds?.length ? { repoIds: scope.repoIds } : {}),
                ...(scope.teamIds?.length ? { teamIds: scope.teamIds } : {}),
            },
        });
        const risk = mapRiskMetricsPayload(res.testopsRisk);
        if (!risk) {
            logger.error("Risk metrics failed schema validation");
            return null;
        }
        return risk;
    } catch (error) {
        logger.error({ err: error }, "Failed to fetch risk metrics");
        return null;
    }
}

/**
 * The input of `testopsJobFailures`: a window and an optional scope. The API serves a window whose
 * last day is at most 90 days after its first day (the page's "90d" window, today minus 90 days to
 * today, is served); a longer one is a GraphQL error, which reads as a failed read.
 */
export type JobFailuresInput = {
    /** First day of the window, included ("YYYY-MM-DD"). */
    sinceDate: string;
    /** Last day of the window, included. */
    untilDate: string;
    repoIds?: string[] | null;
    /** Team scope: the repositories these teams own. */
    teamIds?: string[] | null;
    /** 1 to 100. */
    limit?: number;
};

/**
 * The failing workflows and jobs of the window (CHAOS-8514). A failed read, and an answer that is
 * not the served shape, are `{ fetchFailed: true }`: the card then says so and never shows an
 * empty list in its place.
 */
export async function fetchJobFailures(
    input: JobFailuresInput,
    isTestMode: boolean = false,
    orgIdOverride?: string,
): Promise<JobFailuresState> {
    if (isTestMode) {
        return SAMPLE_JOB_FAILURES_DATA;
    }

    const orgId = await resolveOrgId(orgIdOverride);
    try {
        const res = await graphqlFetch<{ testopsJobFailures: unknown }>(
            TESTOPS_JOB_FAILURES_QUERY,
            {
                orgId,
                input: {
                    sinceDate: input.sinceDate,
                    untilDate: input.untilDate,
                    // A scope is sent only when it is set: an empty list would narrow to nothing.
                    ...(input.repoIds?.length ? { repoIds: input.repoIds } : {}),
                    ...(input.teamIds?.length ? { teamIds: input.teamIds } : {}),
                    limit: input.limit ?? 20,
                },
            },
        );
        const parsed = JobFailuresResultSchema.safeParse(res.testopsJobFailures);
        if (!parsed.success) {
            logger.error(
                { err: parsed.error },
                "Job failures failed schema validation; reporting a failed read",
            );
            return { fetchFailed: true };
        }
        return parsed.data;
    } catch (error) {
        logger.error({ err: error }, "Failed to fetch job failures");
        return { fetchFailed: true };
    }
}

/** The input of `testopsTestWindow`: a window and an optional scope (by ownership). */
export type TestWindowInput = {
    sinceDate: string;
    untilDate: string;
    repoIds?: string[] | null;
    teamIds?: string[] | null;
};

/**
 * Test coverage and the window pass, failure and flake rates. A failed read, and an answer that is
 * not the served shape, are `{ fetchFailed: true }`: the tiles then say so and never show a rate
 * of 0 in its place.
 */
export async function fetchTestWindow(
    input: TestWindowInput,
    isTestMode: boolean = false,
    orgIdOverride?: string,
): Promise<TestWindowState> {
    if (isTestMode) {
        return SAMPLE_TEST_WINDOW;
    }

    const orgId = await resolveOrgId(orgIdOverride);
    try {
        const res = await graphqlFetch<{ testopsTestWindow: unknown }>(TESTOPS_TEST_WINDOW_QUERY, {
            orgId,
            input: {
                sinceDate: input.sinceDate,
                untilDate: input.untilDate,
                // A scope is sent only when it is set: an empty list would narrow to nothing.
                ...(input.repoIds?.length ? { repoIds: input.repoIds } : {}),
                ...(input.teamIds?.length ? { teamIds: input.teamIds } : {}),
            },
        });
        const parsed = TestWindowResultSchema.safeParse(res.testopsTestWindow);
        if (!parsed.success) {
            logger.error(
                { err: parsed.error },
                "Test window failed schema validation; reporting a failed read",
            );
            return { fetchFailed: true };
        }
        return parsed.data;
    } catch (error) {
        logger.error({ err: error }, "Failed to fetch the test window");
        return { fetchFailed: true };
    }
}

/** The input of `coverageBaselines`: the day after the 30 days, and an optional scope. */
export type CoverageBaselinesInput = {
    /** "YYYY-MM-DD"; not included. The baseline is the mean of the 30 days before it. */
    endDate: string;
    repoIds?: string[] | null;
    /** Team scope: the repositories these teams own. */
    teamIds?: string[] | null;
};

/**
 * The coverage baseline of each repository. A failed read (a GraphQL error, or an answer that is
 * not the served shape) is `{ fetchFailed: true }`, never an empty list: an empty list means no
 * repository has a stored coverage row in the 30 days.
 */
export async function fetchCoverageBaselines(
    input: CoverageBaselinesInput,
    isTestMode: boolean = false,
    orgIdOverride?: string,
): Promise<CoverageBaselinesState> {
    if (isTestMode) {
        return SAMPLE_COVERAGE_BASELINES;
    }

    const orgId = await resolveOrgId(orgIdOverride);
    try {
        const res = await graphqlFetch<{ coverageBaselines: unknown }>(
            TESTOPS_COVERAGE_BASELINES_QUERY,
            {
                orgId,
                endDate: input.endDate,
                // A scope is sent only when it is set: an empty list would narrow to nothing.
                ...(input.repoIds?.length ? { repoIds: input.repoIds } : {}),
                ...(input.teamIds?.length ? { teamIds: input.teamIds } : {}),
            },
        );
        const parsed = CoverageBaselinesSchema.safeParse(res.coverageBaselines);
        if (!parsed.success) {
            logger.error(
                { err: parsed.error },
                "Coverage baselines failed schema validation; reporting a failed read",
            );
            return { fetchFailed: true };
        }
        return parsed.data;
    } catch (error) {
        logger.error({ err: error }, "Failed to fetch coverage baselines");
        return { fetchFailed: true };
    }
}

/** The input of `coverageScopeBaseline`: the day after the window and an optional scope. */
export type CoverageScopeBaselineInput = CoverageBaselinesInput;

/**
 * The coverage baseline of the selected scope. A failed read (a GraphQL error, or an answer that
 * is not the served shape) is `{ fetchFailed: true }`, never a missing baseline.
 */
export async function fetchCoverageScopeBaseline(
    input: CoverageScopeBaselineInput,
    isTestMode: boolean = false,
    orgIdOverride?: string,
): Promise<ScopeCoverageBaselineState> {
    if (isTestMode) {
        return SAMPLE_COVERAGE_SCOPE_BASELINE;
    }

    const orgId = await resolveOrgId(orgIdOverride);
    try {
        const res = await graphqlFetch<{ coverageScopeBaseline: unknown }>(
            TESTOPS_COVERAGE_SCOPE_BASELINE_QUERY,
            {
                orgId,
                endDate: input.endDate,
                // An empty list narrows to nothing, so omit an unset scope.
                ...(input.repoIds?.length ? { repoIds: input.repoIds } : {}),
                ...(input.teamIds?.length ? { teamIds: input.teamIds } : {}),
            },
        );
        const parsed = ScopeCoverageBaselineSchema.safeParse(res.coverageScopeBaseline);
        if (!parsed.success) {
            logger.error(
                { err: parsed.error },
                "Coverage scope baseline failed schema validation; reporting a failed read",
            );
            return { fetchFailed: true };
        }
        return parsed.data;
    } catch (error) {
        logger.error({ err: error }, "Failed to fetch the coverage scope baseline");
        return { fetchFailed: true };
    }
}
