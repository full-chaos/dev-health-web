import { setImmediate } from "node:timers/promises";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PersonPage from "./page";
import PersonMetricPage from "./metrics/[metric]/page";

const api = vi.hoisted(() => ({
    health: vi.fn(),
    summary: vi.fn(),
    quadrant: vi.fn(),
    metric: vi.fn(),
    heatmap: vi.fn(),
    evidence: vi.fn(),
}));

vi.mock("@/lib/api/system", () => ({ checkApiHealth: api.health }));
vi.mock("@/lib/api/people", () => ({
    getPersonSummary: api.summary,
    getPersonMetric: api.metric,
    getPersonDrilldown: api.evidence,
}));
vi.mock("@/lib/api/visuals", () => ({ getHeatmap: api.heatmap, getQuadrant: api.quadrant }));
vi.mock("@/components/people/PersonRangeBar", () => ({ PersonRangeBar: () => null }));
vi.mock("@/components/people/PersonMetricCard", () => ({ PersonMetricCard: () => null }));
vi.mock("@/components/shell/PageHeader", () => ({
    PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock("@/components/charts/QuadrantPanel", () => ({
    QuadrantPanel: ({ data }: { data: unknown }) => (data ? <div>Quadrant loaded</div> : null),
}));
vi.mock("@/components/charts/HeatmapPanel", () => ({
    HeatmapPanel: ({ initialData }: { initialData: unknown }) =>
        initialData ? <div>Heatmap loaded</div> : null,
}));
vi.mock("@/components/charts/DonutChart", () => ({ DonutChart: () => null }));
vi.mock("@/components/charts/HorizontalBarChart", () => ({ HorizontalBarChart: () => null }));
vi.mock("@/components/charts/TimeseriesChart", () => ({ TimeseriesChart: () => null }));

const params = { person_id: "person-1", metric: "review_latency" };
const range = { range_days: "30", compare_days: "7" };
const detail = () =>
    PersonPage({ params: Promise.resolve(params), searchParams: Promise.resolve(range) });
const metric = (evidence?: string | string[]) =>
    PersonMetricPage({
        params: Promise.resolve(params),
        searchParams: Promise.resolve({ ...range, evidence, cursor: "next", limit: "12" }),
    });

beforeEach(() => {
    vi.resetAllMocks();
    api.health.mockResolvedValue({ ok: true });
    api.summary.mockResolvedValue({
        person: { display_name: "Sam", identities: [] },
        freshness: { sources: {} },
    });
    api.quadrant.mockResolvedValue({ points: [] });
    api.heatmap.mockResolvedValue({ cells: [] });
    api.metric.mockResolvedValue({ label: "Review latency" });
    api.evidence.mockResolvedValue({ items: [{ title: "Review follow-up" }] });
});

type Read = keyof typeof api;
const metricReads: Read[] = ["health", "summary", "metric", "heatmap"];
const cases: [string, typeof detail, Read[]][] = [
    ["person", detail, ["health", "summary", "quadrant"]],
    ["metric", () => metric(), metricReads],
    ["unrecognized evidence", () => metric("other"), metricReads],
    ["PRs", () => metric("prs"), [...metricReads, "evidence"]],
    ["issues first", () => metric(["issues", "prs"]), [...metricReads, "evidence"]],
];

function started() {
    return Object.entries(api)
        .flatMap(([name, fn]) => fn.mock.calls.map(() => name))
        .sort();
}

describe("People page reads", () => {
    it.each(cases)(
        "starts every eligible read once before any completes: %s",
        async (_, page, reads) => {
            const gate = Promise.withResolvers<void>();
            for (const read of reads) {
                const respond = api[read].getMockImplementation()!;
                api[read].mockImplementationOnce(async () => {
                    await gate.promise;
                    return respond();
                });
            }
            const result = page();
            // Let the route inputs resolve, keeping all API responses pending.
            await setImmediate();
            const inFlight = started();
            gate.resolve();
            await result;
            expect(started()).toEqual([...reads].sort());
            expect(inFlight).toEqual([...reads].sort());
        },
    );

    it.each(cases)("does not retry or skip reads on failure: %s", async (_, page, reads) => {
        api.health.mockResolvedValue({ ok: false });
        for (const read of reads) {
            if (read !== "health") api[read].mockRejectedValue(new Error("unavailable"));
        }
        await page();
        expect(started()).toEqual([...reads].sort());
    });

    it("keeps the quadrant when the summary fails", async () => {
        api.summary.mockRejectedValue(new Error("unavailable"));
        render(await detail());
        expect(screen.getByText("Quadrant loaded")).toBeInTheDocument();
        expect(screen.getByText("Individual metrics")).toBeInTheDocument();
    });

    it("keeps the summary when the quadrant fails", async () => {
        api.quadrant.mockRejectedValue(new Error("unavailable"));
        render(await detail());
        expect(screen.getByText("Sam")).toBeInTheDocument();
    });

    it("keeps the selected evidence when the heatmap fails", async () => {
        api.heatmap.mockRejectedValue(new Error("unavailable"));
        render(await metric(["issues", "prs"]));
        expect(api.evidence).toHaveBeenCalledExactlyOnceWith({
            personId: "person-1",
            metric: "review_latency",
            type: "issues",
            range_days: 30,
            compare_days: 7,
            limit: 12,
            cursor: "next",
        });
        expect(screen.getByText("Review follow-up")).toBeInTheDocument();
    });

    it("keeps the heatmap and metric when the selected evidence fails", async () => {
        api.evidence.mockRejectedValue(new Error("unavailable"));
        render(await metric("prs"));
        expect(api.evidence).toHaveBeenCalledWith(expect.objectContaining({ type: "prs" }));
        expect(screen.getByText("Heatmap loaded")).toBeInTheDocument();
        expect(screen.getByText("Review latency")).toBeInTheDocument();
        expect(
            screen.getByText("Evidence rows will appear once data is ingested."),
        ).toBeInTheDocument();
    });
});
