import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockFetchRiskMetrics } = vi.hoisted(() => ({ mockFetchRiskMetrics: vi.fn() }));

const requireSessionMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ requireSession: requireSessionMock }));
vi.mock("@/lib/api/system", () => ({ checkApiHealth: vi.fn().mockResolvedValue({ ok: true }) }));
vi.mock("@/lib/testops/fetchers", () => ({ fetchRiskMetrics: mockFetchRiskMetrics }));
vi.mock("@/lib/config", () => ({ getServerEnv: () => ({}) }));
vi.mock("@/components/shell/ScopeBar", () => ({ ScopeBar: () => <div /> }));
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
vi.mock("@/components/charts/SparklineChart", () => ({ SparklineChart: () => null }));

import RiskPage from "./page";

const NO_OWNED = "No owned repositories";
const NOT_THIS = /healthy|all clear|No data for this window|No repo risk data/i;

const risk = (filter_empty_reason: string | null | undefined) => ({
    timeseries: [],
    quality_drag_breakdown: [],
    quadrant_data: [],
    filter_empty_reason,
});

beforeEach(() => {
    vi.clearAllMocks();
    requireSessionMock.mockResolvedValue({ user: { org_id: "org-1" } });
});
afterEach(cleanup);

describe("Delivery Risk with a team that owns no repository (CHAOS-14766)", () => {
    it("every tile is the state, with no number and no change", async () => {
        mockFetchRiskMetrics.mockResolvedValue(risk("team_owns_no_repository"));
        render(await RiskPage({ searchParams: Promise.resolve({}) }));
        const tiles = screen.getByTestId("delivery-risk-tiles");
        expect(within(tiles).getAllByText(NO_OWNED)).toHaveLength(3);
        expect(tiles.textContent ?? "").not.toMatch(/\d|--/);
        expect(tiles.textContent).not.toMatch(NOT_THIS);
        expect(within(tiles).queryByText("No prior period")).toBeNull();
    });

    it("the body is the state too, never an empty or healthy-looking one", async () => {
        mockFetchRiskMetrics.mockResolvedValue(risk("team_owns_no_repository"));
        render(await RiskPage({ searchParams: Promise.resolve({}) }));
        expect(screen.getAllByTestId("testops-no-owned-repositories").length).toBeGreaterThan(0);
        expect(screen.queryByTestId("timeseries-chart")).toBeNull();
        expect(screen.queryByTestId("horizontal-bar-chart")).toBeNull();
        expect(screen.queryByTestId("risk-throughput-empty")).toBeNull();
        expect(document.body.textContent).not.toMatch(NOT_THIS);
    });

    it.each([null, undefined])(
        "control: reason %s keeps the empty state and shows no owned-repositories text",
        async (reason) => {
            mockFetchRiskMetrics.mockResolvedValue(risk(reason));
            render(await RiskPage({ searchParams: Promise.resolve({}) }));
            expect(screen.queryByText(NO_OWNED)).toBeNull();
            expect(screen.queryByTestId("testops-no-owned-repositories")).toBeNull();
            expect(screen.getByTestId("risk-throughput-empty")).toBeTruthy();
        },
    );
});
