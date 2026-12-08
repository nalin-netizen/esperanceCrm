import * as React from "react";
import {
  AlertCircle,
  AlertOctagon,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  CircleDashed,
  Clock,
  Flame,
  HelpCircle,
  Info,
  Minus,
  Snowflake,
  Sparkles,
  Sun,
  Tag,
  TrendingDown,
  TrendingUp,
  X
} from "lucide-react";
import {
  evaluateKpiPerformance,
  KPI_LEVEL_META,
  LEAD_TEMPERATURE_META,
  PRIORITY_META,
  resolveSemanticStatus,
  resolveServiceTone,
  resolveSourceMeta,
  tagColorToSemanticTone,
  type KpiEvaluationResult,
  type KpiPerformanceLevel,
  type SemanticTone,
  type StatusDomain,
  type TagRecord
} from "@esperance/ba/shared-core";
import { Badge, ProgressBar, type BadgeTone } from "@/components/ui/primitives";
import { TagOverflowChip } from "@/components/shared/tag-overflow-chip";
import { cn } from "@/lib/utils";

const TONE_CSS_VAR: Record<SemanticTone, string> = {
  brand: "var(--brand)",
  neutral: "var(--neutral)",
  success: "var(--success)",
  info: "var(--info)",
  warning: "var(--warning)",
  danger: "var(--danger)",
  purple: "var(--purple)",
  orange: "var(--orange)",
  cyan: "var(--cyan)",
  emerald: "var(--emerald)",
  pink: "var(--pink)",
  indigo: "var(--indigo)",
  teal: "var(--teal)",
  violet: "var(--violet)",
  rose: "var(--rose)"
};

export function StatusDot({
  tone = "neutral",
  label,
  className
}: {
  tone?: SemanticTone;
  label?: string;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)}>
      <span
        className="h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: TONE_CSS_VAR[tone] ?? TONE_CSS_VAR.neutral }}
        aria-hidden="true"
      />
      {label ? <span className="text-xs font-medium text-foreground">{label}</span> : null}
    </span>
  );
}

export function StatusBadge({
  value,
  domain,
  showDot = false,
  className
}: {
  value: string | null | undefined;
  domain?: StatusDomain;
  showDot?: boolean;
  className?: string;
}) {
  const resolved = resolveSemanticStatus(value, domain);
  return (
    <Badge tone={resolved.tone as BadgeTone} className={className} title={resolved.key}>
      {showDot ? <StatusDot tone={resolved.tone} /> : null}
      <span>{resolved.label}</span>
    </Badge>
  );
}

export function StageIndicator({
  stage,
  domain = "deal",
  className
}: {
  stage: string | null | undefined;
  domain?: StatusDomain;
  className?: string;
}) {
  return <StatusBadge value={stage} domain={domain} showDot className={className} />;
}

export function LeadTemperatureBadge({
  temperature,
  compact = false,
  className
}: {
  temperature: string | null | undefined;
  compact?: boolean;
  className?: string;
}) {
  const key = (temperature ?? "unclassified").toLowerCase();
  const meta =
    key === "hot" || key === "warm" || key === "cold" || key === "unclassified"
      ? LEAD_TEMPERATURE_META[key]
      : LEAD_TEMPERATURE_META.unclassified;

  const Icon =
    meta.id === "hot"
      ? Flame
      : meta.id === "warm"
        ? Sun
        : meta.id === "cold"
          ? Snowflake
          : HelpCircle;

  return (
    <Badge tone={meta.tone as BadgeTone} className={className} title={meta.description}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{compact ? meta.shortLabel : meta.label}</span>
    </Badge>
  );
}

export function PriorityBadge({
  priority,
  className
}: {
  priority: string | null | undefined;
  className?: string;
}) {
  const key = (priority ?? "none").toLowerCase();
  const meta =
    key === "critical" || key === "urgent" || key === "high" || key === "medium" || key === "low" || key === "none"
      ? PRIORITY_META[key]
      : PRIORITY_META.none;

  const Icon =
    meta.id === "critical" || meta.id === "urgent"
      ? AlertOctagon
      : meta.id === "high"
        ? ArrowUpRight
        : meta.id === "medium"
          ? Minus
          : meta.id === "low"
            ? ArrowDownRight
            : CircleDashed;

  return (
    <Badge tone={meta.tone as BadgeTone} className={className} title={`Priority: ${meta.label}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{meta.label}</span>
    </Badge>
  );
}

export function TagBadge({
  tag,
  onRemove,
  className
}: {
  tag: Pick<TagRecord, "id" | "name" | "color" | "category" | "description">;
  onRemove?: (tagId: string) => void;
  className?: string;
}) {
  const tone = tagColorToSemanticTone(tag.color) as BadgeTone;
  return (
    <Badge
      tone={tone}
      className={cn("max-w-[160px] gap-1.5", className)}
      title={tag.description || tag.name}
    >
      <Tag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{tag.name}</span>
      {onRemove ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRemove(tag.id);
          }}
          aria-label={`Remove tag ${tag.name}`}
          className="-mr-1 ml-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full hover:bg-black/10 dark:hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </Badge>
  );
}

export function TagList({
  tags,
  maxVisible = 2,
  className
}: {
  tags?: TagRecord[] | null;
  maxVisible?: number;
  className?: string;
}) {
  if (!tags || tags.length === 0) return null;
  const visible = tags.slice(0, maxVisible);
  const extra = tags.slice(maxVisible);
  return (
    <div className={cn("flex flex-nowrap items-center gap-1.5", className)}>
      {visible.map((t) => (
        <TagBadge key={t.id} tag={t} />
      ))}
      {extra.length > 0 ? <TagOverflowChip tags={extra} /> : null}
    </div>
  );
}

export function ServiceBadge({ name, className }: { name: string; className?: string }) {
  const tone = resolveServiceTone(name) as BadgeTone;
  return (
    <Badge tone={tone} className={cn("text-xs", className)}>
      <span>{name}</span>
    </Badge>
  );
}

export function SourceBadge({ source, className }: { source: string | null | undefined; className?: string }) {
  const meta = resolveSourceMeta(source);
  return (
    <Badge tone={meta.tone as BadgeTone} className={cn("text-xs", className)}>
      <span>{meta.label}</span>
    </Badge>
  );
}

export function KPIStatusBadge({
  level,
  label,
  className
}: {
  level: KpiPerformanceLevel;
  label?: string;
  className?: string;
}) {
  const meta = KPI_LEVEL_META[level] ?? KPI_LEVEL_META.not_evaluated;
  const Icon =
    level === "exceptional"
      ? Sparkles
      : level === "target_achieved"
        ? CheckCircle2
        : level === "on_track"
          ? TrendingUp
          : level === "needs_improvement"
            ? Clock
            : level === "below_target"
              ? TrendingDown
              : level === "critical"
                ? AlertTriangle
                : level === "not_configured"
                  ? CircleDashed
                  : HelpCircle;

  return (
    <Badge tone={meta.tone as BadgeTone} className={className}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label ?? meta.label}</span>
    </Badge>
  );
}

export function PerformanceIndicator({
  evaluation,
  showPercent = true,
  className
}: {
  evaluation: KpiEvaluationResult;
  showPercent?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("inline-flex items-center gap-2", className)}>
      <KPIStatusBadge level={evaluation.level} />
      {showPercent && evaluation.achievementPercent !== null ? (
        <span className="tabular-nums text-xs font-semibold text-foreground">
          {evaluation.achievementPercent}%
        </span>
      ) : null}
    </div>
  );
}

export function ProgressIndicator({
  value,
  max,
  tone,
  label,
  isUnknown = false
}: {
  value: number;
  max: number;
  tone?: SemanticTone;
  label?: string;
  isUnknown?: boolean;
}) {
  const evalRes = tone
    ? null
    : evaluateKpiPerformance({
        actual: isUnknown ? null : value,
        target: isUnknown ? null : max
      });
  const effectiveTone = tone ?? evalRes?.tone ?? "neutral";
  return (
    <ProgressBar
      value={value}
      max={max}
      tone={effectiveTone as BadgeTone}
      label={label}
      isUnknown={isUnknown || (evalRes ? !evalRes.isEvaluated : false)}
    />
  );
}

export function SemanticAlert({
  tone = "info",
  title,
  description,
  action,
  className
}: {
  tone?: Extract<SemanticTone, "success" | "info" | "warning" | "danger" | "purple" | "orange">;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  const classes: Record<typeof tone, string> = {
    success: "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success)]",
    info: "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info)]",
    warning: "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning)]",
    danger: "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger)]",
    purple: "border-[var(--purple-border)] bg-[var(--purple-bg)] text-[var(--purple)]",
    orange: "border-[var(--orange-border)] bg-[var(--orange-bg)] text-[var(--orange)]"
  };
  const Icon =
    tone === "success"
      ? CheckCircle2
      : tone === "danger"
        ? AlertCircle
        : tone === "warning" || tone === "orange"
          ? AlertTriangle
          : Info;

  return (
    <div
      role="status"
      className={cn("flex flex-wrap items-start justify-between gap-3 rounded-[8px] border p-3.5 text-xs", classes[tone], className)}
    >
      <div className="flex items-start gap-2.5">
        <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-semibold">{title}</p>
          {description ? <p className="mt-0.5 opacity-90">{description}</p> : null}
        </div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export function ChartLegend({
  items,
  className
}: {
  items: Array<{ label: string; colorVar: string; value?: string | number }>;
  className?: string;
}) {
  return (
    <div className={cn("mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs", className)}>
      {items.map((item) => (
        <div key={item.label} className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
            style={{ backgroundColor: item.colorVar }}
            aria-hidden="true"
          />
          <span className="text-secondary-foreground">{item.label}</span>
          {item.value !== undefined ? (
            <span className="tabular-nums font-medium text-foreground">{item.value}</span>
          ) : null}
        </div>
      ))}
    </div>
  );
}
