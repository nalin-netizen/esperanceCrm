import type { Metadata } from "next";
import { canPerform, ClientService, TagService, UserService, type ClientStatus, type OnboardingStatus } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { firstParam, oneOf, parsePageParam, parsePageSizeParam } from "@/lib/list-params";
import { ClientsDirectoryView } from "@/features/crm/clients-directory-view";
import { CLIENT_VIEW_KEYS, type ClientViewKey } from "@/features/crm/client-views";

export const metadata: Metadata = { title: "Clients" };
export const dynamic = "force-dynamic";

const SORT_COLS = ["created_at", "company_name", "status", "onboarding_status"] as const;

const VIEW_FILTERS: Record<ClientViewKey, { status?: ClientStatus[]; onboardingStatus?: OnboardingStatus[]; archivedOnly?: boolean }> = {
  all: {},
  prospect: { status: ["prospect"] },
  under_handling: { status: ["prospect"], onboardingStatus: ["not_started"] },
  awaiting_onboarding: { onboardingStatus: ["in_progress", "awaiting_handover"] },
  active: { status: ["active"] },
  inactive: { status: ["inactive", "lost"] },
  archived: { archivedOnly: true }
};

export default async function ClientsPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireServiceContext({ requiredAction: "client:read" });
  const params = await searchParams;
  const pageSize = parsePageSizeParam(params.psize);
  const view = oneOf(params.view, CLIENT_VIEW_KEYS) ?? "all";
  const search = firstParam(params.q);
  const tagId = firstParam(params.tag) || undefined;
  const sortBy = oneOf(params.sort, SORT_COLS) ?? "created_at";
  const sortOrder = firstParam(params.dir) === "asc" ? "asc" : "desc";

  const [res, availableTags] = await Promise.all([
    ClientService.listClients(ctx, {
      ...VIEW_FILTERS[view],
      tagId,
      sortBy,
      sortOrder,
      search,
      page: parsePageParam(params.page),
      pageSize
    }),
    TagService.listTags(ctx)
  ]);

  const personIds = res.items.flatMap((c) => [c.original_generator_id, c.current_handler_id]);
  const namesMap = await UserService.getEmployeeNames(ctx, personIds);
  const employeeNames = Object.fromEntries(namesMap.entries());

  return (
    <ClientsDirectoryView
      clients={res.items}
      employeeNames={employeeNames}
      total={res.total}
      page={res.page}
      pageSize={res.pageSize}
      search={search}
      view={view}
      tagFilter={tagId ?? "all"}
      sortBy={sortBy}
      sortOrder={sortOrder}
      availableTags={availableTags}
      canRegister={canPerform(ctx.actor, "client:register_prospect")}
      canUpdateTags={canPerform(ctx.actor, "client:register_prospect")}
    />
  );
}
