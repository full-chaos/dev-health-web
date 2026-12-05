import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { cleanup, render, screen, within } from "@/test/utils";

const { mockCheckApiHealth, mockFetchTestOpsData, mockFetchJobFailures } = vi.hoisted(() => ({
    mockCheckApiHealth: vi.fn(),
    mockFetchTestOpsData: vi.fn(),
    mockFetchJobFailures: vi.fn(),
}));

const requireSessionMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ requireSession: requireSessionMock }));
beforeEach(() => requireSessionMock.mockResolvedValue({ user: { org_id: "org-1" } }));
vi.mock("next/link", () => ({
    default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
        <a href={href} {...props}>
            {children}
        </a>
    ),
}));
vi.mock("next/navigation", () => ({
    usePathname: () => "/testops",
    useSearchParams: () => new URLSearchParams(),
    useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/api/system", () => ({ checkApiHealth: mockCheckApiHealth }));
vi.mock("@/lib/testops/fetchers", () => ({
    fetchTestOpsData: mockFetchTestOpsData,
    fetchJobFailures: mockFetchJobFailures,
}));
vi.mock("@/lib/config", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/config")>()),
    getServerEnv: () => ({}),
}));
vi.mock("@/components/shell/ScopeBar", () => ({ ScopeBar: () => <div data-testid="scope-bar" /> }));
vi.mock("./TestOpsTabs", () => ({ TestOpsTabs: () => <div data-testid="testops-tabs" /> }));
vi.mock("@/components/shell/PageHeaderEvidenceAction", () => ({
    PageHeaderEvidenceAction: () => <div data-testid="page-evidence" />,
}));
vi.mock("@/components/metrics/MetricCard", () => ({
    MetricCard: ({ label, caption }: { label: string; caption?: string }) => (
        <article data-testid="metric-tile" data-label={label} data-caption={caption ?? ""} />
    ),
}));
vi.mock("@/components/testops/PipelineRateTrendChart", () => ({
    PipelineRateTrendChart: () => <div data-testid="rate-trend-chart" />,
}));
vi.mock("@/components/charts/HeatmapChart", () => ({
    HeatmapChart: () => <div data-testid="heatmap-chart" />,
}));

import TestOpsPage from "./page";

// CHAOS-14957: the Flake Rate tile names the partial and unmarked runs of the day its value is read from.
const counts = (
    reportRuns: number,
    partialRuns: number,
    unmarkedRuns: number,
    unmeasuredDays: number,
) => ({ reportRuns, partialRuns, unmarkedRuns, unmeasuredDays });

type Bucket = { date: string; value: number | null; reportCompleteness?: unknown };

const org = (measure: string, buckets: Bucket[]) => ({
    dimension: "TEAM",
    dimensionValue: "org",
    scope: "ORG",
    measure,
    buckets,
});

const answer = (flake: Bucket[], other?: unknown) => ({
    pipelines: {
        timeseries: [
            org("PIPELINE_SUCCESS_RATE", [
                { date: "2026-09-02", value: 91, reportCompleteness: other },
            ]),
            org("PIPELINE_FAILURE_RATE", [
                { date: "2026-09-02", value: 3, reportCompleteness: other },
            ]),
            org("PIPELINE_DURATION_P95", [
                { date: "2026-09-02", value: 9.8, reportCompleteness: other },
            ]),
        ],
        breakdowns: [],
    },
    tests: { timeseries: [org("TEST_FLAKE_RATE", flake)], breakdowns: [] },
    coverage: {
        timeseries: [
            org("COVERAGE_LINE_PCT", [
                { date: "2026-09-02", value: 60, reportCompleteness: other },
            ]),
        ],
        breakdowns: [],
    },
});

const captions = async (served: unknown) => {
    mockFetchTestOpsData.mockResolvedValue(served);
    render(await TestOpsPage({ searchParams: Promise.resolve({}) }));
    const tiles = within(screen.getByTestId("testops-overview-tiles")).getAllByTestId(
        "metric-tile",
    );
    return Object.fromEntries(
        tiles.map((t) => [t.getAttribute("data-label"), t.getAttribute("data-caption")]),
    );
};

beforeEach(() => {
    vi.clearAllMocks();
    mockCheckApiHealth.mockResolvedValue({ ok: true });
    mockFetchJobFailures.mockResolvedValue({ groups: [], totalCount: 0, truncated: false });
});
afterEach(cleanup);

describe("TestOps overview: the Flake Rate tile and the report completeness of its latest day", () => {
    it("names a partial run, an unmarked run and a day not measured", async () => {
        const c = await captions(
            answer([{ date: "2026-09-02", value: 1.5, reportCompleteness: counts(4, 1, 1, 1) }]),
        );
        expect(c["Flake Rate"]).toBe(
            "Incomplete: 1 of 4 runs partial, 1 of 4 runs not known to be complete, 1 repository day not measured",
        );
    });

    it("names a partial run alone", async () => {
        const c = await captions(
            answer([{ date: "2026-09-02", value: 1.5, reportCompleteness: counts(4, 1, 0, 0) }]),
        );
        expect(c["Flake Rate"]).toBe("Incomplete: 1 of 4 runs partial");
    });

    it("names an unmarked run alone", async () => {
        const c = await captions(
            answer([{ date: "2026-09-02", value: 1.5, reportCompleteness: counts(4, 0, 1, 0) }]),
        );
        expect(c["Flake Rate"]).toBe("Incomplete: 1 of 4 runs not known to be complete");
    });

    it.each([[counts(5, 0, 0, 0)], [null], [undefined]])(
        "control: no note for %o",
        async (served) => {
            const c = await captions(
                answer([{ date: "2026-09-02", value: 1.5, reportCompleteness: served }]),
            );
            expect(c["Flake Rate"]).toBe("");
        },
    );

    it("reads the latest bucket only: an older incomplete day adds no note", async () => {
        const c = await captions(
            answer([
                { date: "2026-09-01", value: 2, reportCompleteness: counts(4, 1, 1, 1) },
                { date: "2026-09-02", value: 1.5, reportCompleteness: counts(5, 0, 0, 0) },
            ]),
        );
        expect(c["Flake Rate"]).toBe("");
    });

    it("leaves the other tiles alone", async () => {
        const bucket = (rc?: unknown) => [
            { date: "2026-09-02", value: 1.5, reportCompleteness: rc },
        ];
        const plain = await captions(answer(bucket()));
        cleanup();
        const withCounts = await captions(answer(bucket(counts(4, 1, 1, 1)), counts(4, 1, 1, 1)));
        for (const label of ["Success Rate", "Failure Rate", "P95 Duration", "Line Coverage"]) {
            expect(withCounts[label]).toBe(plain[label]);
        }
    });
});
