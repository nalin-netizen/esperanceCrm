import type { Metadata } from "next";
import Link from "next/link";
import { formatDateTime, NotificationService } from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { firstParam, parsePageParam, parsePageSizeParam } from "@/lib/list-params";
import { Pagination } from "@/components/tables/pagination-bar";
import { PageHeader, SectionHeader, StatusBadge, StatusDot } from "@/components/shared/kpi-card";
import type { SemanticTone } from "@esperance/ba/shared";
import { Card, CardContent, EmptyState, tabButtonClass } from "@/components/ui/primitives";
import { ButtonLink } from "@/components/ui/button-link";
import { MarkAllReadButton, NotificationReadToggleButton } from "@/features/admin/admin-controls";

export const metadata: Metadata = { title: "Notifications" };
export const dynamic = "force-dynamic";

const CATEGORY_TONES: Record<string, SemanticTone> = {
  transfers: "purple",
  onboarding: "warning",
  daily_updates: "orange",
  imports: "info",
  meetings: "cyan",
  account: "danger"
};

const CATEGORY_LABELS: Record<string, string> = {
  transfers: "Client Transfers",
  onboarding: "Action Required · Onboarding",
  daily_updates: "Performance & Daily Updates",
  imports: "Excel Imports",
  meetings: "Meetings",
  account: "Account & Security"
};

export default async function NotificationsPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requirePageAccess("/notifications");
  const params = await searchParams;
  const unreadOnly = firstParam(params.filter) === "unread";
  const pageSize = parsePageSizeParam(params.psize);
  const res = await NotificationService.listForActorPage(ctx, {
    unreadOnly,
    page: parsePageParam(params.page),
    pageSize
  });
  const notifications = res.items;
  const psizeQuery = params.psize ? `psize=${pageSize}` : "";

  const grouped = new Map<string, Array<Record<string, unknown>>>();
  for (const n of notifications) {
    const cat = String(n.category || "general");
    const list = grouped.get(cat) ?? [];
    list.push(n);
    grouped.set(cat, list);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications"
        description="Grouped alerts across client transfers, onboarding handovers, imports, and reporting deadlines."
        actions={<MarkAllReadButton />}
      />

      <nav aria-label="Notification filter" className="flex flex-wrap gap-1.5 border-b border-border pb-2">
        <Link href={`/notifications${psizeQuery ? `?${psizeQuery}` : ""}`} className={tabButtonClass(!unreadOnly)} aria-current={!unreadOnly ? "page" : undefined}>
          All
        </Link>
        <Link href={`/notifications?filter=unread${psizeQuery ? `&${psizeQuery}` : ""}`} className={tabButtonClass(unreadOnly)} aria-current={unreadOnly ? "page" : undefined}>
          Unread
        </Link>
      </nav>

      {notifications.length === 0 ? (
        <EmptyState
          title={res.page > 1 ? "No notifications on this page" : "All caught up"}
          description={res.page > 1 ? "Go back to an earlier page." : unreadOnly ? "You have no unread notifications." : "You have no recent notifications."}
        />
      ) : (
        <div className="space-y-5">
          {Array.from(grouped.entries()).map(([cat, rows]) => (
            <div key={cat}>
              <SectionHeader title={CATEGORY_LABELS[cat] ?? "General Updates"} />
              <Card>
                <CardContent className="divide-y divide-border p-0 text-[13px]">
                  {rows.map((n) => (
                    <div key={String(n.id)} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <StatusDot tone={CATEGORY_TONES[cat] ?? "neutral"} />
                          <span className="font-semibold text-foreground">{String(n.title)}</span>
                          <StatusBadge value={n.is_read ? "read" : "unread"} domain="notification" />
                        </div>
                        <p className="mt-0.5 text-secondary-foreground">{String(n.message)}</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {formatDateTime(String(n.created_at))}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <NotificationReadToggleButton notificationId={String(n.id)} isRead={Boolean(n.is_read)} />
                        {n.action_url ? (
                          <ButtonLink href={String(n.action_url)} variant="outline" size="sm">Open Record</ButtonLink>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>
          ))}
        </div>
      )}

      <Pagination page={res.page} pageSize={res.pageSize} total={res.total} />
    </div>
  );
}
