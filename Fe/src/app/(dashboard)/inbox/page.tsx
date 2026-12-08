import type { Metadata } from "next";
import { WorkItemService, toIstDateString } from "@esperance/ba";
import { PageHeader } from "@/components/shared/kpi-card";
import { requireServiceContext } from "@/lib/supabase/server";
import { firstParam, parsePageParam, parsePageSizeParam } from "@/lib/list-params";
import { InboxView } from "@/features/workspace/inbox-view";
import { WorkspaceDock } from "@/features/workspace/workspace-dock";

export const metadata: Metadata = { title: "Inbox" };
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function InboxPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireServiceContext();
  const params = await searchParams;
  const showArchived = firstParam(params.view) === "archived";
  const [items, archived] = await Promise.all([
    WorkItemService.listMine(ctx),
    showArchived
      ? WorkItemService.listArchived(ctx, { page: parsePageParam(params.page), pageSize: parsePageSizeParam(params.psize) })
      : Promise.resolve(null)
  ]);
  const card = firstParam(params.card);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Inbox"
        description="Capture tasks and notes quickly, then plan them onto your board. Archiving a card never cancels a business obligation."
        actions={<WorkspaceDock active="inbox" />}
      />
      <InboxView
        initialItems={items}
        todayIst={toIstDateString()}
        currentUserId={ctx.actor.userId}
        initialCardId={card && UUID_RE.test(card) ? card : null}
        archived={archived}
      />
    </div>
  );
}
