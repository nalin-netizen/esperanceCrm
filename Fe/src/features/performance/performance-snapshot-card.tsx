import Link from "next/link";
import { ArrowRight, TrendingUp } from "lucide-react";
import { PerformanceService, type ServiceContext } from "@esperance/ba";
import {
  formatPercent,
  PerformanceBadge,
  PerformanceProgressBar,
  PerformanceTrendIndicator
} from "@/components/performance/performance-ui";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";

/**
 * Compact personal performance summary for role dashboards. Uses the same
 * centralized engine as /my-performance, so numbers always match.
 */
export async function PerformanceSnapshotCard({ ctx }: { ctx: ServiceContext }) {
  const snap = await PerformanceService.getPerformanceSnapshot(ctx).catch(() => null);
  if (!snap || !snap.hasPersonalKpis) return null;
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          <TrendingUp className="h-4 w-4" aria-hidden="true" /> My Performance · {snap.period.label}
        </CardTitle>
        <Link href="/my-performance" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
          Details <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-2xl font-semibold tabular-nums text-foreground">{formatPercent(snap.overall.score)}</span>
          <PerformanceBadge level={snap.overall.level} label={snap.overall.label} />
          <PerformanceTrendIndicator direction={snap.trend.direction} deltaPp={snap.trend.deltaPp} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {snap.topKpis.map((k) => (
            <PerformanceProgressBar
              key={k.code}
              label={k.name}
              level={k.level}
              progressPct={k.progressPct}
              expectedMarkerPct={snap.isActivePeriod ? k.expectedMarkerPct : null}
              valueText={`${k.score != null ? `${k.score}%` : "—"} · ${k.label}`}
            />
          ))}
        </div>
        {snap.opportunityCount > 0 ? (
          <p className="text-xs text-muted-foreground">
            {snap.opportunityCount} improvement suggestion{snap.opportunityCount === 1 ? "" : "s"} on{" "}
            <Link href="/my-performance" className="font-medium text-primary hover:underline">My Performance</Link>.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
