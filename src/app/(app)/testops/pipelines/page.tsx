import { NoOrgNotice } from "@/components/NoOrgNotice";
import { requireSession } from "@/lib/auth";
import { MetricCard } from "@/components/metrics/MetricCard";
import { MetricStrip } from "@/components/metrics/MetricStrip";
import { PageHeader } from "@/components/shell/PageHeader";
import { PageHeaderEvidenceAction } from "@/components/shell/PageHeaderEvidenceAction";
import { ScopeBar } from "@/components/shell/ScopeBar";
import { filtersFromPageParams } from "@/components/shell/scopeBarConfig";
import { ServiceUnavailable } from "@/components/ServiceUnavailable";
import { FailurePatternsCard } from "@/components/testops/FailurePatternsCard";
import { InvestigateTestOps } from "@/components/testops/InvestigateTestOps";
import { PipelineRateTrendChart } from "@/components/testops/PipelineRateTrendChart";
import { NoOwnedRepositoriesState } from "@/components/testops/NoOwnedRepositoriesState";
import { DataState } from "@/components/ui/DataState";
import { Section } from "@/components/ui/Section";
import { checkApiHealth } from "@/lib/api/system";
import { fetchPipelineRunCounts, fetchTestOpsData } from "@/lib/testops/fetchers";
import { PIPELINE_RUN_COUNT_MEASURES, type PipelineRunCounts } from "@/lib/testops/runCounts";
import { buildFailurePatternsModel } from "@/lib/testops/failure-patterns";
import { buildPipelineRateTrend, hasPipelineRateData } from "@/lib/testops/rateTrend";
import { testOpsScopeFromFilters } from "@/lib/testops/scope";
import type { BreakdownResult } from "@/lib/graphql/schemas/analytics";
import { getServerEnv } from "@/lib/config";
import { pageEmptyReason, teamOwnsNoRepository } from "@/lib/metrics/filterEmptyReason";

import { resolveTestOpsTiles, testOpsEvidenceSubject } from "../testOpsEvidence";
import { TestOpsTabs } from "../TestOpsTabs";

type PipelinesPageProps = {
    searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
};

const formatCount = (n: number | null) => (n === null ? "Not reported" : n.toLocaleString("en-US"));

function RunCountsLine({ counts }: { counts: PipelineRunCounts }) {
    const showStaleNote =
        counts.unfinished !== null && counts.unfinishedStale !== null && counts.unfinishedStale > 0;
    return (
        <div data-testid="testops-run-counts" className="mt-3 flex flex-col gap-1 text-body-sm">
            <p className="text-(--ink)">
                {`Completed ${formatCount(counts.completed)} · Cancelled ${formatCount(counts.cancelled)} · Skipped ${formatCount(counts.skipped)} · Unfinished ${formatCount(counts.unfinished)}`}
            </p>
            {showStaleNote ? (
                <p className="text-(--ink-muted)">
                    {`${formatCount(counts.unfinishedStale)} of ${formatCount(counts.unfinished)} unfinished runs were not re-read in 6 hours and may be finished`}
                </p>
            ) : null}
        </div>
    );
}

export default async function PipelinesPage({ searchParams }: PipelinesPageProps) {
    const params = (await searchParams) ?? {};
    const encodedFilter = Array.isArray(params.f) ? params.f[0] : params.f;
    const roleParam = Array.isArray(params.role) ? params.role[0] : params.role;
    const activeRole = typeof roleParam === "string" ? roleParam : undefined;

    const filters = filtersFromPageParams(encodedFilter, params, { view: "testops" });

    const env = getServerEnv();
    const isTestMode =
        env.DEV_HEALTH_TEST_MODE === "true" || env.NEXT_PUBLIC_DEV_HEALTH_TEST_MODE === "true";
    // No org on the session: nothing is requested (the TestOps reads reject without one).
    if (!isTestMode && !(await requireSession()).user.org_id) return <NoOrgNotice />;

    const rangeDays = filters?.time?.range_days ?? 14;
    const today = new Date();
    const endDate = filters?.time?.end_date ?? today.toISOString().slice(0, 10);
    const startDate =
        filters?.time?.start_date ??
        new Date(today.getTime() - rangeDays * 86_400_000).toISOString().slice(0, 10);
    const dateRange = { startDate, endDate };
    // The scope bar's team and repository selection narrows every read, as on the other tabs.
    const { analytics: analyticsScope } = testOpsScopeFromFilters(filters);

    const [health, testOpsData, runCountsState] = await Promise.all([
        checkApiHealth(),
        fetchTestOpsData(
            {
                timeseries: [
                    {
                        dimension: "TEAM",
                        measure: "PIPELINE_SUCCESS_RATE",
                        interval: "DAY",
                        dateRange,
                    },
                    {
                        dimension: "TEAM",
                        measure: "PIPELINE_FAILURE_RATE",
                        interval: "DAY",
                        dateRange,
                    },
                    {
                        dimension: "TEAM",
                        measure: "PIPELINE_DURATION_P95",
                        interval: "DAY",
                        dateRange,
                    },
                    {
                        dimension: "TEAM",
                        measure: "PIPELINE_QUEUE_TIME",
                        interval: "DAY",
                        dateRange,
                    },
                    {
                        dimension: "TEAM",
                        measure: "PIPELINE_RERUN_RATE",
                        interval: "DAY",
                        dateRange,
                    },
                ],
                breakdowns: [
                    {
                        dimension: "TEAM",
                        measure: "PIPELINE_FAILURE_RATE",
                        dateRange,
                        topN: 10,
                    },
                ],
                filters: analyticsScope,
            },
            isTestMode,
        ),
        // A read of its own: before the API serves the counts it refuses them, and only the line is lost.
        fetchPipelineRunCounts(
            {
                timeseries: PIPELINE_RUN_COUNT_MEASURES.map((measure) => ({
                    dimension: "TEAM" as const,
                    measure,
                    interval: "DAY" as const,
                    dateRange,
                })),
                breakdowns: [],
                filters: analyticsScope,
            },
            isTestMode,
        ),
    ]);
    const runCounts = "counts" in runCountsState ? runCountsState.counts : undefined;

    if (!health.ok && !isTestMode) {
        return <ServiceUnavailable landmark={false} />;
    }

    const pipelineTimeseries = testOpsData.pipelines.timeseries || [];
    const pipelineBreakdowns = testOpsData.pipelines.breakdowns || [];
    const fetchFailed = Boolean(testOpsData.fetchFailed);
    // The server's reason for the whole answer (a team that owns no repository); never derived here.
    const emptyReason = pageEmptyReason(
        testOpsData.pipelines.filterEmptyReason,
        testOpsData.tests.filterEmptyReason,
        testOpsData.coverage.filterEmptyReason,
    );

    const tiles = resolveTestOpsTiles(
        [
            { id: "PIPELINE_SUCCESS_RATE", ts: pipelineTimeseries },
            { id: "PIPELINE_FAILURE_RATE", ts: pipelineTimeseries },
            { id: "PIPELINE_DURATION_P95", ts: pipelineTimeseries },
            { id: "PIPELINE_QUEUE_TIME", ts: pipelineTimeseries },
            { id: "PIPELINE_RERUN_RATE", ts: pipelineTimeseries },
        ],
        emptyReason,
    );

    const rateTrend = buildPipelineRateTrend(pipelineTimeseries);
    const failurePatterns = buildFailurePatternsModel(
        pipelineBreakdowns.find((b: BreakdownResult) => b.measure === "PIPELINE_FAILURE_RATE"),
        "%",
    );

    return (
        // Rendered inside the shared app shell: the layout owns the navigation, the
        // page padding and the `<main>` landmark.
        <div className="flex min-w-0 flex-1 flex-col gap-8">
            <PageHeader
                title="TestOps"
                subtitle="CI/CD pipeline health and performance."
                actions={
                    <PageHeaderEvidenceAction
                        subject={testOpsEvidenceSubject("TestOps pipelines", tiles)}
                    />
                }
            ></PageHeader>

            {/* Approved order: header, scope bar, tab row, content. */}
            <ScopeBar view="testops" />

            <TestOpsTabs activeId="pipelines" filters={filters} role={activeRole} />

            <MetricStrip data-testid="testops-pipelines-tiles">
                {tiles.map((tile) => (
                    <MetricCard
                        key={tile.id}
                        label={tile.label}
                        value={tile.value}
                        valueText={tile.valueText}
                        valueIsMessage={tile.valueIsMessage}
                        hideTrend={tile.valueIsMessage}
                        unit={tile.unit}
                        delta={tile.delta}
                        deltaSlot={tile.noDelta ? <></> : undefined}
                        deltaUnavailableLabel="Insufficient history"
                        inverseGood={tile.inverseGood}
                        spark={tile.spark}
                        caption={tile.note}
                    />
                ))}
            </MetricStrip>

            {/* The denominators note stays with the chart it explains (it protects meaning). */}
            <Section
                title="Pipeline trends"
                description={
                    <>
                        Success Rate and Failure Rate are shares of <em>completed</em> pipeline
                        runs. A sustained dip of the success rate flags CI instability before it
                        blocks delivery.
                    </>
                }
                data-testid="testops-pipeline-trends"
            >
                {fetchFailed ? (
                    <DataState
                        variant="error"
                        title="Pipeline trend could not be loaded"
                        message="Pipeline analytics could not be loaded. Please try again later."
                    />
                ) : teamOwnsNoRepository(emptyReason) ? (
                    <NoOwnedRepositoriesState />
                ) : !hasPipelineRateData(rateTrend) ? (
                    <DataState
                        variant="no-data-connected"
                        title="Pipeline trend not populated"
                        description="Success-rate history appears here once pipeline runs are ingested for this scope."
                    />
                ) : (
                    <>
                        <p className="text-label-caps uppercase text-(--ink-muted)">Percent</p>
                        <PipelineRateTrendChart points={rateTrend} />
                        {runCounts ? <RunCountsLine counts={runCounts} /> : null}
                    </>
                )}
            </Section>

            <div className="grid gap-4.5 lg:grid-cols-2">
                <FailurePatternsCard
                    model={failurePatterns}
                    fetchFailed={fetchFailed}
                    emptyReason={emptyReason}
                />
                <InvestigateTestOps filters={filters} role={activeRole} />
            </div>
        </div>
    );
}
