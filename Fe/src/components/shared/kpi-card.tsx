import * as React from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Clock } from "lucide-react";
import { evaluateKpiPerformance, formatDateTime, type KpiEvaluationInput } from "@esperance/ba/shared-core";
import { Badge, Card, CardContent, type BadgeTone } from "@/components/ui/primitives";
import { KPIStatusBadge, ProgressIndicator, StatusBadge } from "@/components/shared/semantic-badges";
import { cn } from "@/lib/utils";

export * from "@/components/shared/semantic-badges";

export function PageContainer({
  children,
  className
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={cn("space-y-6", className)}>{children}</div>;
}

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

export function PageHeader({
  title,
  description,
  breadcrumb,
  actions
}: {
  title: string;
  description?: string;
  breadcrumb?: BreadcrumbItem[];
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        {breadcrumb && breadcrumb.length > 0 ? (
          <nav aria-label="Page breadcrumb" className="mb-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {breadcrumb.map((item, idx) => (
              <React.Fragment key={idx}>
                {idx > 0 ? <span aria-hidden="true">/</span> : null}
                {item.href ? (
                  <Link href={item.href} className="hover:text-foreground">
                    {item.label}
                  </Link>
                ) : (
                  <span className="font-medium text-foreground">{item.label}</span>
                )}
              </React.Fragment>
            ))}
          </nav>
        ) : null}
        <h1 className="text-[24px] font-semibold leading-tight tracking-tight text-foreground">
          {title}
        </h1>
        {description ? (
          <p className="mt-1 text-[13px] leading-relaxed text-secondary-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function SectionHeader({
  title,
  description,
  action
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="text-[18px] font-semibold leading-snug text-foreground">{title}</h2>
        {description ? <p className="text-[13px] text-secondary-foreground">{description}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function RAGIndicator({ status, label }: { status: "red" | "yellow" | "green"; label?: string }) {
  const toneMap: Record<
    "red" | "yellow" | "green",
    { tone: BadgeTone; icon: React.ComponentType<{ className?: string }>; text: string }
  > = {
    green: { tone: "success", icon: CheckCircle2, text: label ?? "On Track" },
    yellow: { tone: "warning", icon: Clock, text: label ?? "Needs Attention" },
    red: { tone: "danger", icon: AlertTriangle, text: label ?? "Below Target" }
  };
  const cfg = toneMap[status];
  const Icon = cfg.icon;
  return (
    <Badge tone={cfg.tone} className="shrink-0 gap-1 whitespace-nowrap">
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      <span>{cfg.text}</span>
    </Badge>
  );
}

export function KPICard({
  label,
  value,
  sublabel,
  rag,
  kpiInput,
  periodLabel,
  icon,
  href
}: {
  label: string;
  value: string | number;
  sublabel?: string;
  rag?: "red" | "yellow" | "green";
  kpiInput?: KpiEvaluationInput;
  periodLabel?: string;
  icon?: React.ReactNode;
  href?: string;
}) {
  const evaluation = kpiInput ? evaluateKpiPerformance(kpiInput) : null;

  const card = (
    <Card
      className={cn(
        "h-full transition-colors",
        href && "hover:border-[var(--border-strong)] hover:bg-[var(--hover-bg)]/40"
      )}
    >
      <CardContent className="flex h-full flex-col justify-between p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-medium text-secondary-foreground">{label}</span>
          <div className="flex items-center gap-1.5">
            {periodLabel ? (
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {periodLabel}
              </span>
            ) : null}
            {icon ? <span className="shrink-0 text-muted-foreground" aria-hidden="true">{icon}</span> : null}
          </div>
        </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2 pt-2.5">
            <span className="tabular-nums text-[28px] font-semibold leading-none tracking-tight text-foreground">
              {value}
            </span>
          {evaluation ? (
            <KPIStatusBadge level={evaluation.level} />
          ) : rag ? (
            <RAGIndicator status={rag} />
          ) : null}
        </div>
        {evaluation && evaluation.isEvaluated && kpiInput?.actual != null && kpiInput?.target != null ? (
          <div className="mt-2.5">
            <ProgressIndicator
              value={kpiInput.actual}
              max={evaluation.effectiveTarget ?? kpiInput.target}
              tone={evaluation.tone}
            />
          </div>
        ) : null}
        <p className="mt-2 min-h-[16px] text-xs text-muted-foreground">
          {sublabel ?? "\u00A0"}
        </p>
      </CardContent>
    </Card>
  );

  return href ? (
    <Link href={href} className="block h-full rounded-[8px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {card}
    </Link>
  ) : (
    card
  );
}

export { KPICard as ColoredMetricCard };

export interface TimelineItem {
  id: string;
  title: string;
  subtitle?: string;
  timestamp: string;
  badge?: string;
}

export function Timeline({ items }: { items: TimelineItem[] }) {
  if (items.length === 0) {
    return <p className="text-xs text-muted-foreground">No timeline events recorded yet.</p>;
  }
  return (
    <ol className="relative space-y-4 border-l border-border pl-4">
      {items.map((item) => (
        <li key={item.id} className="relative">
          <span
            className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-card bg-[var(--brand-green)]"
            aria-hidden="true"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium text-foreground">{item.title}</p>
            {item.badge ? <StatusBadge value={item.badge} /> : null}
          </div>
          {item.subtitle ? (
            <p className="mt-0.5 text-xs text-secondary-foreground">{item.subtitle}</p>
          ) : null}
          <time className="mt-1 block text-xs text-muted-foreground">
            {formatDateTime(item.timestamp)}
          </time>
        </li>
      ))}
    </ol>
  );
}
