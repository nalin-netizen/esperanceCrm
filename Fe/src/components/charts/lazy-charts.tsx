"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/primitives";

/**
 * Code-split chart entry points. recharts is only downloaded on pages that
 * actually render a chart, after the page content is interactive, instead of
 * being part of each route's initial JS. Charts cannot render on the server
 * anyway (ResponsiveContainer needs a measured width), so `ssr: false` loses
 * nothing; the placeholder reserves the exact chart height to avoid layout shift.
 */
const chartPlaceholder = (height: number) =>
  function ChartPlaceholder() {
    return <Skeleton className="w-full" style={{ height }} />;
  };

export const EosBarChart = dynamic(() => import("./eos-charts").then((m) => m.EosBarChart), {
  ssr: false,
  loading: chartPlaceholder(240)
});

export const EosLineChart = dynamic(() => import("./eos-charts").then((m) => m.EosLineChart), {
  ssr: false,
  loading: chartPlaceholder(220)
});
