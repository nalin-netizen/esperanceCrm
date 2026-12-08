"use client";

import * as React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";
import { resolveSemanticStatus, type SemanticTone } from "@esperance/ba/shared-core";
import { ChartLegend } from "@/components/shared/semantic-badges";

const TOOLTIP_STYLE: React.CSSProperties = {
  backgroundColor: "var(--popover)",
  borderColor: "var(--border)",
  color: "var(--popover-foreground)",
  borderRadius: "8px",
  fontSize: "12px",
  boxShadow: "var(--shadow-sm)"
};

const TONE_TO_CHART_COLOR: Record<SemanticTone, string> = {
  brand: "var(--chart-1)",
  success: "var(--chart-won)",
  emerald: "var(--chart-won)",
  danger: "var(--chart-lost)",
  warning: "var(--chart-warning)",
  orange: "var(--orange)",
  info: "var(--chart-info)",
  purple: "var(--chart-purple)",
  cyan: "var(--chart-cyan)",
  neutral: "var(--chart-neutral)",
  pink: "var(--pink)",
  indigo: "var(--indigo)",
  teal: "var(--teal)",
  violet: "var(--violet)",
  rose: "var(--rose)"
};

const CATEGORICAL_SERIES = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)"
] as const;

function formatAxisLabel(raw: unknown): string {
  const s = String(raw ?? "");
  return s
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function EosBarChart({
  data,
  xKey,
  yKey,
  color = "var(--chart-1)",
  height = 240,
  layout = "horizontal",
  seriesLabel = "Count",
  colorMode = "semantic",
  showLegend = false
}: {
  data: Array<Record<string, unknown>>;
  xKey: string;
  yKey: string;
  color?: string;
  height?: number;
  layout?: "horizontal" | "vertical";
  seriesLabel?: string;
  /** "semantic": match stage/status tokens automatically; "categorical": cycle safe palette; "single": solid series color. */
  colorMode?: "semantic" | "categorical" | "single";
  showLegend?: boolean;
}) {
  if (data.length === 0) {
    return (
      <div className="flex h-[200px] items-center justify-center text-xs text-muted-foreground">
        No data recorded for this period.
      </div>
    );
  }

  const isVertical = layout === "vertical";
  const resolveColor = (row: Record<string, unknown>, idx: number): string => {
    if (colorMode === "single") return color;
    if (colorMode === "categorical") {
      return CATEGORICAL_SERIES[idx % CATEGORICAL_SERIES.length]!;
    }
    const rawKey = String(row[xKey] ?? "");
    const resolved = resolveSemanticStatus(rawKey);
    if (!resolved.isFallback) {
      return TONE_TO_CHART_COLOR[resolved.tone] ?? color;
    }
    return CATEGORICAL_SERIES[idx % CATEGORICAL_SERIES.length]!;
  };

  const legendItems = showLegend
    ? data.map((row, idx) => ({
        label: formatAxisLabel(row[xKey]),
        colorVar: resolveColor(row, idx),
        value: String(row[yKey] ?? 0)
      }))
    : [];

  return (
    <div>
      <div style={{ width: "100%", height }} role="region" aria-label="Analytics bar chart">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            layout={layout}
            margin={{ top: 10, right: 16, left: isVertical ? 4 : -8, bottom: 4 }}
          >
            <CartesianGrid
              strokeDasharray="3 3"
              stroke="var(--border)"
              vertical={isVertical}
              horizontal={!isVertical}
            />
            {/* Direct XAxis/YAxis children (never wrapped in a Fragment — Recharts v2 ignores Fragments) */}
            <XAxis
              type={isVertical ? "number" : "category"}
              dataKey={isVertical ? undefined : xKey}
              allowDecimals={!isVertical ? undefined : false}
              tickFormatter={isVertical ? undefined : formatAxisLabel}
              tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              type={isVertical ? "category" : "number"}
              dataKey={isVertical ? xKey : undefined}
              width={isVertical ? 116 : 36}
              allowDecimals={isVertical ? undefined : false}
              tickFormatter={isVertical ? formatAxisLabel : undefined}
              tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              cursor={{ fill: "var(--hover-bg)", opacity: 0.65 }}
              contentStyle={TOOLTIP_STYLE}
              labelFormatter={formatAxisLabel}
              formatter={(val: number | string) => [val, seriesLabel]}
              labelStyle={{ color: "var(--popover-foreground)", fontWeight: 600 }}
              itemStyle={{ color: "var(--popover-foreground)" }}
            />
            <Bar
              dataKey={yKey}
              name={seriesLabel}
              fill={color}
              barSize={isVertical ? 18 : 36}
              radius={isVertical ? [0, 4, 4, 0] : [4, 4, 0, 0]}
              isAnimationActive={false}
            >
              {data.map((entry, idx) => (
                <Cell key={`cell-${String(entry[xKey] ?? idx)}`} fill={resolveColor(entry, idx)} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      {showLegend && legendItems.length > 0 ? <ChartLegend items={legendItems} /> : null}
    </div>
  );
}

export function EosLineChart({
  data,
  xKey,
  yKey,
  color = "var(--chart-1)",
  height = 220,
  seriesLabel = "Value"
}: {
  data: Array<Record<string, unknown>>;
  xKey: string;
  yKey: string;
  color?: string;
  height?: number;
  seriesLabel?: string;
}) {
  if (data.length === 0) {
    return (
      <div className="flex h-[200px] items-center justify-center text-xs text-muted-foreground">
        No trend data recorded yet.
      </div>
    );
  }
  return (
    <div style={{ width: "100%", height }} role="region" aria-label="Analytics trend chart">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 10, right: 16, left: -8, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis dataKey={xKey} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} axisLine={false} tickLine={false} />
          <YAxis width={36} allowDecimals={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} axisLine={false} tickLine={false} />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            formatter={(val: number | string) => [val, seriesLabel]}
            labelStyle={{ color: "var(--popover-foreground)", fontWeight: 600 }}
            itemStyle={{ color: "var(--popover-foreground)" }}
          />
          <Line
            type="monotone"
            dataKey={yKey}
            name={seriesLabel}
            stroke={color}
            strokeWidth={2}
            dot={{ r: 3 }}
            activeDot={{ r: 5 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
