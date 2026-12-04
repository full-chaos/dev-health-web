"use client";

import type { CSSProperties } from "react";

import { LineChart } from "echarts/charts";

import { Chart } from "./Chart";
import { formatChartValue, type ChartValueFormat } from "./chartValueFormat";
import { useChartTheme } from "./chartTheme";
import { escapeHtml } from "./escapeHtml";
import { buildTooltip, dotRing, lineMark, pointSymbolSize } from "./chartConventions";
import { orderTimeseriesPoints, type TimeseriesPoint } from "./timeseriesData";
import { echarts } from "@/lib/echartsInit";

echarts.use([LineChart]);

export type TimeseriesBaseline = {
    value: number;
    label?: string;
};

type TimeseriesChartProps = {
    data: TimeseriesPoint[];
    height?: number | string;
    width?: number | string;
    className?: string;
    style?: CSSProperties;
    valueFormat?: ChartValueFormat;
    baseline?: TimeseriesBaseline;
};

export function buildBaselineMarkLine(baseline: TimeseriesBaseline | undefined, color: string) {
    if (!baseline || !Number.isFinite(baseline.value)) {
        return undefined;
    }
    return {
        silent: true,
        symbol: "none",
        lineStyle: { type: "dashed" as const, color, width: 1 },
        label: {
            show: Boolean(baseline.label),
            formatter: baseline.label ?? "",
            position: "insideEndTop" as const,
            color,
        },
        data: [{ yAxis: baseline.value }],
    };
}

/**
 * A muted full-height band behind each day whose data is not known to be complete (the muted band of
 * CompletionRangeChart's planning range): a silent bar series on a hidden 0..1 axis, one bar per marked day.
 */
export function buildIncompleteBand(notes: Array<string | undefined>, color: string) {
    if (!notes.some(Boolean)) {
        return undefined;
    }
    return {
        type: "bar" as const,
        yAxisIndex: 1,
        data: notes.map((note) => (note ? 1 : null)),
        barWidth: "70%",
        silent: true,
        z: 0,
        itemStyle: { color, opacity: 0.16 },
        emphasis: { disabled: true },
    };
}

type NumericChartParam = {
    name?: string;
    value?: number | string;
    marker?: string;
};

export function TimeseriesChart({
    data,
    height = 280,
    width = "100%",
    className,
    style,
    valueFormat = "number",
    baseline,
}: TimeseriesChartProps) {
    const chartTheme = useChartTheme();
    const { categories, values, incompleteNotes } = orderTimeseriesPoints(data);
    const baselineMarkLine = buildBaselineMarkLine(baseline, chartTheme.muted);
    const incompleteBand = buildIncompleteBand(incompleteNotes, chartTheme.muted);
    const noteByCategory = new Map(categories.map((category, i) => [category, incompleteNotes[i]]));

    const mergedStyle: CSSProperties = {
        height,
        width,
        ...style,
    };

    const formatValue = (value: number | string | null | undefined): string => {
        // A null point is missing data (a gap), never Number(null) === 0.
        if (value === null) return "No data";
        const numeric = typeof value === "number" ? value : Number(value);
        return Number.isFinite(numeric) ? formatChartValue(numeric, valueFormat) : `${value ?? ""}`;
    };

    return (
        <Chart
            option={{
                tooltip: buildTooltip(chartTheme, {
                    crosshair: true,
                    formatter: (params: unknown): string => {
                        const list = Array.isArray(params) ? params : [params];
                        return list
                            .filter(
                                (entry) => (entry as { seriesType?: string }).seriesType !== "bar",
                            )
                            .map((entry) => {
                                const item = entry as NumericChartParam;
                                const label = item.name ?? "Value";
                                const note = item.name ? noteByCategory.get(item.name) : undefined;
                                // ECharts hands a raw-null data point to the formatter as `undefined`.
                                const line = `${item.marker ?? ""}${escapeHtml(label)}: ${escapeHtml(formatValue(item.value ?? null))}`;
                                return note ? `${line}<br/>${escapeHtml(note)}` : line;
                            })
                            .join("<br/>");
                    },
                }),
                grid: { left: 24, right: 16, top: 32, bottom: 32, containLabel: true },
                xAxis: {
                    type: "category",
                    data: categories,
                    axisTick: { show: false },
                    axisLine: { lineStyle: { color: chartTheme.grid } },
                    axisLabel: { color: chartTheme.muted, formatter: formatValue },
                },
                yAxis: [
                    {
                        type: "value",
                        splitLine: { lineStyle: { color: chartTheme.grid } },
                        axisLabel: { color: chartTheme.muted },
                    },
                    { type: "value", min: 0, max: 1, show: false },
                ],
                series: [
                    {
                        type: "line",
                        data: values,
                        smooth: true,
                        symbol: "circle",
                        // A dot only on the last point and on isolated points (see chartConventions).
                        // ECharts' default `showAllSymbol: "auto"` hides symbols between label ticks on a dense
                        // category axis, which can hide the end dot; `pointSymbolSize` already limits the dots.
                        showAllSymbol: true,
                        symbolSize: pointSymbolSize(values),
                        itemStyle: dotRing(chartTheme),
                        lineStyle: lineMark,
                        areaStyle: { opacity: 0.12 },
                        ...(baselineMarkLine ? { markLine: baselineMarkLine } : {}),
                    },
                    ...(incompleteBand ? [incompleteBand] : []),
                ],
            }}
            className={className}
            style={mergedStyle}
            chartTheme={chartTheme}
        />
    );
}
