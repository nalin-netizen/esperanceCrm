import type { Metadata } from "next";
import { MeetingService } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { oneOf, parsePageParam, parsePageSizeParam } from "@/lib/list-params";
import { MeetingsView } from "@/features/crm/activities-meetings-views";

export const metadata: Metadata = { title: "Meetings" };
export const dynamic = "force-dynamic";

const MEETING_STATUSES = ["scheduled", "rescheduled", "completed", "no_show", "cancelled"] as const;

export default async function MeetingsPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireServiceContext({ requiredAction: "meeting:manage" });
  const params = await searchParams;
  const status = oneOf(params.status, MEETING_STATUSES);
  const res = await MeetingService.listMeetingsPage(ctx, {
    status,
    page: parsePageParam(params.page),
    pageSize: parsePageSizeParam(params.psize)
  });
  return (
    <MeetingsView
      meetings={res.items}
      total={res.total}
      page={res.page}
      pageSize={res.pageSize}
      statusFilter={status ?? "all"}
    />
  );
}