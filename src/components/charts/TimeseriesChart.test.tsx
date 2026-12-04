import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test/utils";

import { orderTimeseriesPoints } from "./timeseriesData";
import { buildBaselineMarkLine, buildIncompleteBand, TimeseriesChart } from "./TimeseriesChart";

const chartTheme = {
    text: "#111827",
    grid: "#e5e7eb",
    muted: "#6b7280",
    background: "#ffffff",
    stroke: "#d1d5db",
    accent1: "#2563eb",
    accent2: "#7c3aed",
    accent3: "#ef4444",
};

const { chartSpy } = vi.hoisted(() => ({
    chartSpy: vi.fn(),
}));

vi.mock("./chartTheme", () => ({
    useChartTheme: () => chartTheme,
    useChartColors: () => [],
}));

vi.mock("./Chart", () => ({
    Chart: (props: unknown) => {
        chartSpy(props);
        return <div data-testid="timeseries-chart" />;
    },
}));

describe("orderTimeseriesPoints", () => {
    it("orders by the full ISO day, not the display label, across a year boundary", () => {
        // Deliberately out of order and spanning Dec→Jan; labels are compact "MM-DD".
        // Lexically "01-*" < "12-*", so sorting by the label would wrongly put January
        // first and corrupt the trend line (CHAOS-2079 regression).
        const input = [
            { day: "2027-01-02", value: 5, label: "01-02" },
            { day: "2026-12-30", value: 1, label: "12-30" },
            { day: "2027-01-01", value: 4, label: "01-01" },
            { day: "2026-12-31", value: 2, label: "12-31" },
        ];
        const { categories, values } = orderTimeseriesPoints(input);
        expect(categories).toEqual(["12-30", "12-31", "01-01", "01-02"]);
        expect(values).toEqual([1, 2, 4, 5]);
    });

    it("falls back to `day` for the label when none is provided (back-compat)", () => {
        const { categories } = orderTimeseriesPoints([
            { day: "2026-06-02", value: 1 },
            { day: "2026-06-01", value: 2 },
        ]);
        expect(categories).toEqual(["2026-06-01", "2026-06-02"]);
    });
});

describe("buildBaselineMarkLine", () => {
    const color = "#49454f";

    it("returns undefined when no baseline is provided", () => {
        expect(buildBaselineMarkLine(undefined, color)).toBeUndefined();
    });

    it("returns undefined for a non-finite baseline value", () => {
        expect(buildBaselineMarkLine({ value: Number.NaN }, color)).toBeUndefined();
    });

    it("builds a silent dashed markLine pinned to the baseline value", () => {
        const markLine = buildBaselineMarkLine({ value: 80, label: "Target baseline" }, color);
        expect(markLine).toMatchObject({
            silent: true,
            symbol: "none",
            lineStyle: { type: "dashed", color },
            data: [{ yAxis: 80 }],
        });
        expect(markLine?.label).toMatchObject({ show: true, formatter: "Target baseline" });
    });

    it("hides the label when none is given", () => {
        const markLine = buildBaselineMarkLine({ value: 80 }, color);
        expect(markLine?.label).toMatchObject({ show: false });
    });
});

describe("TimeseriesChart render path", () => {
    beforeEach(() => {
        chartSpy.mockClear();
    });

    type CapturedOption = {
        series: Array<{
            data: number[];
            markLine?: { data: Array<{ yAxis: number }> };
        }>;
    };

    const capturedOption = (): CapturedOption => {
        expect(chartSpy).toHaveBeenCalledTimes(1);
        return (chartSpy.mock.calls[0][0] as { option: CapturedOption }).option;
    };

    it("plots the baseline on the same 0–100 scale as percent series values (CHAOS-2163 gap class)", () => {
        // Coverage-page path: backend percent values arrive already on 0–100.
        // The 80% target must land inside the series range, not at 0.8.
        render(
            <TimeseriesChart
                data={[
                    { day: "2026-06-01", value: 72 },
                    { day: "2026-06-02", value: 85 },
                    { day: "2026-06-03", value: 91 },
                ]}
                valueFormat="percent"
                baseline={{ value: 80, label: "Target baseline" }}
            />,
        );

        const option = capturedOption();
        const series = option.series[0];
        // Series data passes through unscaled (0–100, not 0–1)…
        expect(series.data).toEqual([72, 85, 91]);
        // …and the baseline sits on the same scale, between min and max.
        const baselineY = series.markLine?.data[0]?.yAxis;
        expect(baselineY).toBe(80);
        expect(baselineY).toBeGreaterThan(Math.min(...series.data));
        expect(baselineY).toBeLessThan(Math.max(...series.data));
    });

    it("omits markLine entirely when no baseline is given", () => {
        render(
            <TimeseriesChart
                data={[
                    { day: "2026-06-01", value: 72 },
                    { day: "2026-06-02", value: 85 },
                ]}
            />,
        );

        const series = capturedOption().series[0];
        expect(series.markLine).toBeUndefined();
    });
});

describe("TimeseriesChart with a null (missing) point", () => {
    beforeEach(() => chartSpy.mockClear());

    it("orderTimeseriesPoints keeps null as null and 0 as 0", () => {
        const { values } = orderTimeseriesPoints([
            { day: "2026-06-01", value: 0 },
            { day: "2026-06-02", value: null },
            { day: "2026-06-03", value: 4 },
        ]);
        expect(values).toEqual([0, null, 4]);
    });

    it("passes the null through as a gap and the tooltip says 'No data', never 0", () => {
        render(
            <TimeseriesChart
                data={[
                    { day: "2026-06-01", value: 5 },
                    { day: "2026-06-02", value: null },
                ]}
            />,
        );
        const option = (chartSpy.mock.calls.at(-1)?.[0] as { option: Record<string, unknown> })
            .option as {
            series: Array<{ data: Array<number | null>; connectNulls?: boolean }>;
            tooltip: { formatter: (p: unknown) => string };
        };
        expect(option.series[0].data).toEqual([5, null]);
        expect(option.series[0].connectNulls ?? false).toBe(false);
        const html = option.tooltip.formatter([{ name: "2026-06-02", value: null }]);
        expect(html).toContain("No data");
        expect(html).not.toMatch(/:\s*0/);
    });

    it("says 'No data' when ECharts hands a raw-null point to the tooltip as undefined", () => {
        render(<TimeseriesChart data={[{ day: "2026-06-02", value: null }]} />);
        const option = (chartSpy.mock.calls.at(-1)?.[0] as { option: Record<string, unknown> })
            .option as { tooltip: { formatter: (p: unknown) => string } };
        expect(option.tooltip.formatter([{ name: "2026-06-02", value: undefined }])).toContain(
            "No data",
        );
    });

    it("still formats a produced 0 in the tooltip", () => {
        render(<TimeseriesChart data={[{ day: "2026-06-01", value: 0 }]} valueFormat="number" />);
        const option = (chartSpy.mock.calls.at(-1)?.[0] as { option: Record<string, unknown> })
            .option as { tooltip: { formatter: (p: unknown) => string } };
        expect(option.tooltip.formatter([{ name: "2026-06-01", value: 0 }])).toMatch(/:\s*0/);
    });
});

describe("TimeseriesChart incomplete days (CHAOS-14845)", () => {
    beforeEach(() => chartSpy.mockClear());

    it("orderTimeseriesPoints carries each day's note in day order", () => {
        const { incompleteNotes } = orderTimeseriesPoints([
            { day: "2026-01-03", value: 2, incompleteNote: "Incomplete: 1 of 4 runs partial" },
            { day: "2026-01-02", value: 1 },
        ]);
        expect(incompleteNotes).toEqual([undefined, "Incomplete: 1 of 4 runs partial"]);
    });

    it("builds no band when no day is incomplete", () => {
        expect(buildIncompleteBand([undefined, undefined], chartTheme.muted)).toBeUndefined();
    });

    it("draws a silent muted band only behind the incomplete days, on its own hidden 0..1 axis", () => {
        render(
            <TimeseriesChart
                data={[
                    { day: "2026-01-01", value: 98 },
                    {
                        day: "2026-01-02",
                        value: 97,
                        incompleteNote: "Incomplete: 1 of 4 runs partial",
                    },
                    {
                        day: "2026-01-03",
                        value: null,
                        incompleteNote: "Incomplete: 1 repository day not measured",
                    },
                ]}
            />,
        );
        const option = (chartSpy.mock.calls.at(-1)?.[0] as { option: Record<string, unknown> })
            .option as {
            series: Array<{
                type: string;
                data: Array<number | null>;
                silent?: boolean;
                yAxisIndex?: number;
            }>;
            yAxis: Array<{ show?: boolean; min?: number; max?: number }>;
            tooltip: { formatter: (p: unknown) => string };
        };
        const [line, band] = option.series;
        expect(line.type).toBe("line");
        expect(line.data).toEqual([98, 97, null]);
        expect(band).toMatchObject({
            type: "bar",
            silent: true,
            yAxisIndex: 1,
            data: [null, 1, 1],
        });
        expect(option.yAxis[1]).toMatchObject({ show: false, min: 0, max: 1 });
        const html = option.tooltip.formatter([
            { name: "2026-01-02", value: 97, seriesType: "line" },
            { name: "2026-01-02", value: 1, seriesType: "bar" },
        ]);
        expect(html).toContain("2026-01-02");
        expect(html).toContain("Incomplete: 1 of 4 runs partial");
        expect(html.split("<br/>")).toHaveLength(2);
    });

    it("adds no band series and no note for a complete series", () => {
        render(<TimeseriesChart data={[{ day: "2026-01-01", value: 98 }]} />);
        const option = (chartSpy.mock.calls.at(-1)?.[0] as { option: Record<string, unknown> })
            .option as {
            series: unknown[];
            tooltip: { formatter: (p: unknown) => string };
        };
        expect(option.series).toHaveLength(1);
        expect(option.tooltip.formatter([{ name: "2026-01-01", value: 98 }])).not.toContain(
            "Incomplete",
        );
    });
});
