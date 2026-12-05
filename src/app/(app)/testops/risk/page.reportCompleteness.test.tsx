import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockFetchRiskMetrics } = vi.hoisted(() => ({
    mockFetchRiskMetrics: vi.fn(),
}));

const requireSessionMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ requireSession: requireSessionMock }));
beforeEach(() => requireSessionMock.mockResolvedValue({ user: { org_id: "org-1" } }));
vi.mock("@/lib/api/system", () => ({ checkApiHealth: vi.fn().mockResolvedValue({ ok: true }) }));
vi.mock("@/lib/testops/fetchers", () => ({ fetchRiskMetrics: mockFetchRiskMetrics }));
vi.mock("@/lib/config", () => ({ getServerEnv: () => ({}) }));
vi.mock("@/components/shell/ScopeBar", () => ({ ScopeBar: () => <div data-testid="scope-bar" /> }));
vi.mock("@/components/shell/PageHeader", () => ({
    PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock("@/components/charts/TimeseriesChart", () => ({
    TimeseriesChart: () => <div data-testid="timeseries-chart" />,
}));
vi.mock("@/components/charts/HorizontalBarChart", () => ({
    HorizontalBarChart: () => <div data-testid="horizontal-bar-chart" />,
}));
vi.mock("@/components/charts/QuadrantChart", () => ({
    QuadrantChart: () => <div data-testid="quadrant-chart" />,
}));

import RiskPage from "./page";

// CHAOS-14944: the Release Confidence tile names the partial and unmarked runs behind its test pass rate.
const risk = (extra: Record<string, unknown>) => ({
    timeseries: [{ date: "2026-09-01", riskScore: 0.2 }],
    quality_drag_breakdown: [],
    quadrant_data: [],
    release_confidence: 0.8,
    quality_drag_hours: 7,
    pipeline_stability: 0.9,
    ...extra,
});

const counts = (
    reportRuns: number,
    partialRuns: number,
    unmarkedRuns: number,
    unmeasuredDays: number,
) => ({ reportRuns, partialRuns, unmarkedRuns, unmeasuredDays });

const confidenceCaption = async () => {
    render(await RiskPage({ searchParams: Promise.resolve({}) }));
    return within(screen.getByTestId("delivery-risk-tiles")).getByText(
        /Overall confidence score for deployments/,
    );
};

describe("Delivery Risk: the Release Confidence tile and the report completeness of its test runs", () => {
    beforeEach(() => vi.clearAllMocks());

    it("names a partial run, an unmarked run and a day not measured", async () => {
        mockFetchRiskMetrics.mockResolvedValue(
            risk({ test_report_completeness: counts(4, 1, 1, 1) }),
        );
        expect((await confidenceCaption()).textContent).toBe(
            "Overall confidence score for deployments · Incomplete: 1 of 4 runs partial, 1 of 4 runs not known to be complete, 1 repository day not measured",
        );
    });

    it.each([[counts(5, 0, 0, 0)], [undefined]])(
        "control: keeps the caption plain for %o",
        async (served) => {
            mockFetchRiskMetrics.mockResolvedValue(risk({ test_report_completeness: served }));
            expect((await confidenceCaption()).textContent).toBe(
                "Overall confidence score for deployments",
            );
        },
    );
});
