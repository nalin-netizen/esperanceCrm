/**
 * EOS centralized skeleton system.
 *
 * Every route-level `loading.tsx` composes these building blocks so loading
 * states share one look and match the real component dimensions (PageHeader,
 * KPICard, Card, table rows, form fields). Colors come only from the
 * `--skeleton` / `--border` / `--card` theme tokens, so Light and Dark mode are
 * handled by globals.css. The pulse animation is disabled by the global
 * `prefers-reduced-motion` rule.
 *
 * Skeletons are placeholders only — they never show fake text or numbers.
 */
import * as React from "react";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardHeader, Skeleton } from "@/components/ui/primitives";

export { Skeleton };

/** Accessible wrapper: announced once to screen readers, visuals hidden. */
export function LoadingRegion({
  label = "Loading content",
  className,
  children
}: {
  label?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className={className}>
      <span className="sr-only">{label}</span>
      <div aria-hidden="true">{children}</div>
    </div>
  );
}

/** Mirrors `PageHeader` (24px title, sm description, optional action buttons). */
export function PageHeaderSkeleton({ actions = 2, description = true }: { actions?: number; description?: boolean }) {
  return (
    <div className="mb-6 flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="space-y-2">
        <Skeleton className="h-7 w-56 max-w-full" />
        {description ? <Skeleton className="h-4 w-80 max-w-full" /> : null}
      </div>
      {actions > 0 ? (
        <div className="flex flex-wrap gap-2">
          {Array.from({ length: actions }).map((_, i) => (
            <Skeleton key={i} className="h-9 w-28" />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Mirrors `KPICard` (p-4, label row, 28px value, sublabel). */
export function KPICardSkeleton() {
  return (
    <Card>
      <CardContent className="p-4">
        <Skeleton className="h-3.5 w-24" />
        <Skeleton className="mt-3 h-7 w-20" />
        <Skeleton className="mt-3 h-3 w-32 max-w-full" />
      </CardContent>
    </Card>
  );
}

const KPI_GRID: Record<number, string> = {
  3: "grid gap-4 sm:grid-cols-2 lg:grid-cols-3",
  4: "grid gap-4 sm:grid-cols-2 lg:grid-cols-4",
  5: "grid gap-4 sm:grid-cols-2 lg:grid-cols-5",
  6: "grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
};

export function KPIGridSkeleton({ count = 4 }: { count?: 3 | 4 | 5 | 6 }) {
  return (
    <div className={KPI_GRID[count]}>
      {Array.from({ length: count }).map((_, i) => (
        <KPICardSkeleton key={i} />
      ))}
    </div>
  );
}

/** Card with header + chart area matching `EosBarChart` default height (240px). */
export function ChartSkeleton({ height = 240, className }: { height?: number; className?: string }) {
  return (
    <Card className={className}>
      <CardHeader>
        <Skeleton className="h-4 w-48" />
      </CardHeader>
      <CardContent>
        <div className="flex items-end gap-3" style={{ height }}>
          {[55, 80, 40, 90, 65, 30, 75].map((h, i) => (
            <Skeleton key={i} className="flex-1 rounded-b-none" style={{ height: `${h}%` }} />
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

/** Card with a divided list (recent activity / queues on dashboards). */
export function ListCardSkeleton({ rows = 5, className }: { rows?: number; className?: string }) {
  return (
    <Card className={className}>
      <CardHeader className="flex flex-row items-center justify-between">
        <Skeleton className="h-4 w-44" />
        <Skeleton className="h-3 w-16" />
      </CardHeader>
      <CardContent className="divide-y divide-border p-0">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center justify-between px-5 py-3">
            <div className="space-y-1.5">
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="h-3 w-28" />
            </div>
            <Skeleton className="h-5 w-16" />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

/** Toolbar row: search input + filter controls. */
export function TableToolbarSkeleton({ filters = 2 }: { filters?: number }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Skeleton className="h-9 w-72 max-w-full" />
      {Array.from({ length: filters }).map((_, i) => (
        <Skeleton key={i} className="h-9 w-36" />
      ))}
    </div>
  );
}

/**
 * Mirrors `DataTable` / the shared table primitives: 44px muted header band,
 * 56px rows with 16px cell padding, badge-sized pills and a trailing action
 * cell, plus the shared `Pagination` footer. Rows are capped so a 100-row page
 * size never renders 100 placeholders.
 */
export function TableSkeleton({
  columns = 5,
  rows = 8,
  toolbar = true,
  pagination = true
}: {
  columns?: number;
  rows?: number;
  toolbar?: boolean;
  pagination?: boolean;
}) {
  const widths = ["w-40", "w-24", "w-20", "w-28", "w-16", "w-24", "w-20", "w-14"];
  const visibleRows = Math.min(rows, 10);
  const cell = (c: number) =>
    c === 0 ? (
      <div className="space-y-1.5">
        <Skeleton className="h-3.5 w-40" />
        <Skeleton className="h-3 w-24" />
      </div>
    ) : c === columns - 1 ? (
      <div className="flex justify-end gap-1">
        <Skeleton className="h-9 w-9" />
        <Skeleton className="h-9 w-9" />
      </div>
    ) : c % 3 === 1 ? (
      <Skeleton className="h-[26px] w-20" />
    ) : (
      <Skeleton className={cn("h-3.5", widths[c % widths.length])} />
    );
  return (
    <div className="space-y-3">
      {toolbar ? <TableToolbarSkeleton /> : null}
      <div className="overflow-hidden rounded-[8px] border border-border bg-card">
        <div
          className="grid h-11 items-center gap-6 border-b border-border bg-muted px-4"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: columns }).map((_, c) => (
            <Skeleton key={c} className={cn("h-3.5", c === columns - 1 ? "ml-auto w-12" : widths[c % widths.length])} />
          ))}
        </div>
        <div className="divide-y divide-border">
          {Array.from({ length: visibleRows }).map((_, r) => (
            <div
              key={r}
              className="grid h-14 items-center gap-6 px-4"
              style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
            >
              {Array.from({ length: columns }).map((_, c) => (
                <div key={c}>{cell(c)}</div>
              ))}
            </div>
          ))}
        </div>
      </div>
      {pagination ? <PaginationSkeleton /> : null}
    </div>
  );
}

/** Mirrors the shared `Pagination` footer (range text, rows selector, page buttons). */
export function PaginationSkeleton() {
  return (
    <div className="flex flex-col gap-3 rounded-[8px] border border-border bg-card px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-3">
        <Skeleton className="h-4 w-44" />
        <Skeleton className="h-9 w-[76px]" />
      </div>
      <div className="flex gap-1">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className={i === 1 || i === 4 ? "h-9 w-20" : "h-9 w-9"} />
        ))}
      </div>
    </div>
  );
}

/** Mirrors `FilterBar` (search + filter selects inside a card). */
export function FilterBarSkeleton({ filters = 3 }: { filters?: number }) {
  return (
    <div className="rounded-[8px] border border-border bg-card p-3">
      <TableToolbarSkeleton filters={filters} />
    </div>
  );
}
/** Form card: label + input pairs in a 2-column grid, submit button. */
export function FormSkeleton({ fields = 6, columns = 2, title = true }: { fields?: number; columns?: 1 | 2; title?: boolean }) {
  return (
    <Card>
      {title ? (
        <CardHeader>
          <Skeleton className="h-4 w-52" />
        </CardHeader>
      ) : null}
      <CardContent className="space-y-5">
        <div className={cn("grid gap-4", columns === 2 && "sm:grid-cols-2")}>
          {Array.from({ length: fields }).map((_, i) => (
            <div key={i} className="space-y-1.5">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-9 w-full" />
            </div>
          ))}
        </div>
        <div className="flex justify-end">
          <Skeleton className="h-9 w-32" />
        </div>
      </CardContent>
    </Card>
  );
}

/** Tab strip used by detail/profile pages. */
export function TabsSkeleton({ tabs = 4 }: { tabs?: number }) {
  return (
    <div className="flex gap-2 border-b border-border pb-2">
      {Array.from({ length: tabs }).map((_, i) => (
        <Skeleton key={i} className="h-9 w-24" />
      ))}
    </div>
  );
}

/** Vertical timeline (activity feeds, lead history). */
export function ActivityTimelineSkeleton({ items = 5 }: { items?: number }) {
  return (
    <ol className="relative space-y-5 border-l border-border pl-4">
      {Array.from({ length: items }).map((_, i) => (
        <li key={i} className="relative space-y-1.5">
          <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-[var(--skeleton)]" />
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-3.5 w-48" />
            <Skeleton className="h-5 w-16" />
          </div>
          <Skeleton className="h-3 w-64 max-w-full" />
          <Skeleton className="h-3 w-32" />
        </li>
      ))}
    </ol>
  );
}

/** Key/value attribute card (lead/client sidebars, attribution). */
export function AttributeCardSkeleton({ rows = 7 }: { rows?: number }) {
  return (
    <Card className="h-fit">
      <CardHeader>
        <Skeleton className="h-4 w-44" />
      </CardHeader>
      <CardContent className="space-y-3">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex justify-between">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-3 w-28" />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

/** Lead / client / deal detail: header, tabs + timeline, attribute sidebar. */
export function DetailPageSkeleton() {
  return (
    <LoadingRegion label="Loading record details" className="space-y-6">
      <PageHeaderSkeleton actions={4} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <TabsSkeleton />
          <Card>
            <CardContent>
              <ActivityTimelineSkeleton />
            </CardContent>
          </Card>
        </div>
        <AttributeCardSkeleton />
      </div>
    </LoadingRegion>
  );
}

/** Employee profile: header, tabs, two-column attribute + form panels. */
export function ProfileSkeleton() {
  return (
    <LoadingRegion label="Loading employee profile" className="space-y-6">
      <PageHeaderSkeleton actions={1} />
      <TabsSkeleton tabs={5} />
      <div className="grid gap-6 lg:grid-cols-2">
        <AttributeCardSkeleton rows={8} />
        <FormSkeleton fields={4} columns={1} />
      </div>
    </LoadingRegion>
  );
}

export function TaskCardSkeleton() {
  return (
    <Card>
      <CardContent className="space-y-2 p-3">
        <Skeleton className="h-3.5 w-44 max-w-full" />
        <Skeleton className="h-3 w-28 max-w-full" />
        <div className="flex gap-1.5 pt-1">
          <Skeleton className="h-5 w-14" />
          <Skeleton className="h-5 w-16" />
        </div>
      </CardContent>
    </Card>
  );
}

export function BoardColumnSkeleton({ cards = 3 }: { cards?: number }) {
  return (
    <div className="w-72 shrink-0 space-y-3 rounded-[10px] border border-border bg-muted/40 p-3">
      <div className="flex items-center justify-between">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-4 w-7" />
      </div>
      {Array.from({ length: cards }).map((_, i) => (
        <TaskCardSkeleton key={i} />
      ))}
    </div>
  );
}

export function BoardSkeleton({ columns = 4 }: { columns?: number }) {
  return (
    <LoadingRegion label="Loading your board" className="space-y-4">
      <PageHeaderSkeleton actions={1} />
      <Skeleton className="h-12 w-full rounded-[10px]" />
      <TableToolbarSkeleton filters={3} />
      <div className="flex gap-3 overflow-hidden">
        {Array.from({ length: columns }).map((_, c) => (
          <BoardColumnSkeleton key={c} cards={3 - (c % 2)} />
        ))}
      </div>
    </LoadingRegion>
  );
}

export function MonthCalendarSkeleton() {
  return (
    <div className="flex-1 overflow-hidden rounded-[10px] border border-border bg-card">
      <div className="grid grid-cols-7 border-b border-border bg-muted/40 p-2">
        {Array.from({ length: 7 }).map((_, i) => (
          <Skeleton key={i} className="mx-auto h-3.5 w-10" />
        ))}
      </div>
      <div className="grid grid-cols-7">
        {Array.from({ length: 35 }).map((_, i) => (
          <div key={i} className="min-h-[108px] space-y-1.5 border-b border-r border-border p-2 [&:nth-child(7n)]:border-r-0">
            <Skeleton className="h-5 w-5 rounded-full" />
            {i % 3 === 0 ? <Skeleton className="h-5 w-full" /> : null}
            {i % 4 === 0 ? <Skeleton className="h-5 w-4/5" /> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

export function WeekCalendarSkeleton() {
  return (
    <div className="flex-1 overflow-hidden rounded-[10px] border border-border bg-card">
      <div className="grid grid-cols-8 border-b border-border bg-muted/40 p-2.5 gap-2">
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="h-5 w-full" />
        ))}
      </div>
      <div className="space-y-2 p-3">
        {Array.from({ length: 8 }).map((_, r) => (
          <Skeleton key={r} className="h-10 w-full" />
        ))}
      </div>
    </div>
  );
}

export function EventDetailsSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-6 w-48" />
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-28 w-full" />
    </div>
  );
}

export function TaskDetailsSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-10 w-full" />
      <div className="grid grid-cols-3 gap-3">
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
      </div>
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-32 w-full" />
    </div>
  );
}

export function PlannerSkeleton() {
  return (
    <LoadingRegion label="Loading your planner" className="space-y-4">
      <PageHeaderSkeleton actions={1} />
      <Skeleton className="h-14 w-full rounded-[10px]" />
      <div className="flex flex-col gap-3 lg:flex-row">
        <div className="w-full shrink-0 space-y-3 rounded-[10px] border border-border bg-card p-3.5 lg:w-[248px]">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-44 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
        <MonthCalendarSkeleton />
      </div>
    </LoadingRegion>
  );
}

/** Deal pipeline board: stage columns with stacked cards. */
export function KanbanSkeleton({ columns = 5 }: { columns?: number }) {
  return (
    <div className="flex gap-4 overflow-hidden">
      {Array.from({ length: columns }).map((_, c) => (
        <div key={c} className="w-64 shrink-0 space-y-3 rounded-[8px] border border-border bg-muted/40 p-3">
          <div className="flex items-center justify-between">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-4 w-6" />
          </div>
          {Array.from({ length: 3 - (c % 2) }).map((_, i) => (
            <Card key={i}>
              <CardContent className="space-y-2 p-3">
                <Skeleton className="h-3.5 w-40" />
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-3 w-16" />
              </CardContent>
            </Card>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Upcoming-items list grouped by day (meetings, interviews). */
export function CalendarSkeleton({ days = 3 }: { days?: number }) {
  return (
    <div className="space-y-4">
      {Array.from({ length: days }).map((_, d) => (
        <div key={d} className="space-y-2">
          <Skeleton className="h-3.5 w-32" />
          <ListCardSkeleton rows={2} />
        </div>
      ))}
    </div>
  );
}

/** Settings: left section nav + form panels. */
export function SettingsSkeleton() {
  return (
    <LoadingRegion label="Loading settings" className="space-y-5">
      <PageHeaderSkeleton actions={0} />
      <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
        <Card className="h-fit">
          <CardContent className="space-y-2 p-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-8 w-full" />
            ))}
          </CardContent>
        </Card>
        <div className="space-y-6">
          <FormSkeleton fields={4} />
          <TableSkeleton columns={4} rows={4} toolbar={false} pagination={false} />
        </div>
      </div>
    </LoadingRegion>
  );
}

/** HR documents / proposal files list. */
export function DocumentListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <Card>
      <CardContent className="divide-y divide-border p-0">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center gap-3 px-4 py-3">
            <Skeleton className="h-8 w-8" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-3.5 w-48" />
              <Skeleton className="h-3 w-28" />
            </div>
            <Skeleton className="h-5 w-20" />
            <Skeleton className="h-8 w-20" />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

/** Excel import: mode switch, drop zone, mapping/preview table, batch history. */
export function ImportPreviewSkeleton() {
  return (
    <LoadingRegion label="Loading Excel import workspace" className="space-y-6">
      <PageHeaderSkeleton actions={2} />
      <div className="flex gap-2">
        <Skeleton className="h-8 w-36" />
        <Skeleton className="h-8 w-36" />
      </div>
      <Card>
        <CardContent className="flex flex-col items-center gap-3 py-10">
          <Skeleton className="h-10 w-10 rounded-full" />
          <Skeleton className="h-4 w-64 max-w-full" />
          <Skeleton className="h-3 w-48" />
          <Skeleton className="mt-2 h-9 w-36" />
        </CardContent>
      </Card>
      <TableSkeleton columns={6} rows={5} toolbar={false} pagination={false} />
    </LoadingRegion>
  );
}

/** Generic table page: header + toolbar + table (+ optional create form). */
export function TablePageSkeleton({
  label = "Loading records",
  columns = 6,
  rows = 10,
  actions = 1,
  withForm = false,
  kpis
}: {
  label?: string;
  columns?: number;
  rows?: number;
  actions?: number;
  withForm?: boolean;
  kpis?: 3 | 4 | 5 | 6;
}) {
  return (
    <LoadingRegion label={label} className="space-y-6">
      <PageHeaderSkeleton actions={actions} />
      {kpis ? <KPIGridSkeleton count={kpis} /> : null}
      {withForm ? <FormSkeleton fields={6} /> : null}
      <TableSkeleton columns={columns} rows={rows} />
    </LoadingRegion>
  );
}

/**
 * Role dashboard: heading, KPI row, chart + attention panel, two list cards.
 * The structure is shared by all seven role dashboards (Admin, Ops, Manager,
 * HR, SDR, BDM, Sales) which all render this same grid shape.
 */
export function DashboardSkeleton() {
  return (
    <LoadingRegion label="Loading dashboard" className="space-y-6">
      <PageHeaderSkeleton actions={3} />
      <KPIGridSkeleton count={6} />
      <div className="grid gap-6 lg:grid-cols-3">
        <ChartSkeleton className="lg:col-span-2" />
        <ListCardSkeleton rows={3} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <ListCardSkeleton />
        <ListCardSkeleton />
      </div>
    </LoadingRegion>
  );
}

/** Reports / performance: header, KPI row, two charts, leaderboard table. */
export function ReportSkeleton({ kpis = 4 }: { kpis?: 3 | 4 | 5 | 6 }) {
  return (
    <LoadingRegion label="Loading report" className="space-y-6">
      <PageHeaderSkeleton actions={0} />
      <KPIGridSkeleton count={kpis} />
      <div className="grid gap-6 lg:grid-cols-2">
        <ChartSkeleton />
        <ChartSkeleton />
      </div>
      <TableSkeleton columns={6} rows={6} toolbar={false} pagination={false} />
    </LoadingRegion>
  );
}

/** Multi-step wizard (client registration, onboarding). */
export function WizardSkeleton({ steps = 4 }: { steps?: number }) {
  return (
    <LoadingRegion label="Loading form" className="space-y-6">
      <PageHeaderSkeleton actions={0} />
      <div className="flex gap-3">
        {Array.from({ length: steps }).map((_, i) => (
          <div key={i} className="flex items-center gap-2">
            <Skeleton className="h-6 w-6 rounded-full" />
            <Skeleton className="h-3.5 w-24" />
          </div>
        ))}
      </div>
      <FormSkeleton fields={8} />
    </LoadingRegion>
  );
}
