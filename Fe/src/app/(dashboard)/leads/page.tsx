import type { Metadata } from "next";
import {
  canPerform,
  getPermissionScope,
  LeadService,
  ReportService,
  ServiceCatalogService,
  TagService,
  UserService,
  type LeadPriority,
  type LeadTemperature,
  type LeadWorkflowStatus
} from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { firstParam, oneOf, parsePageParam, parsePageSizeParam } from "@/lib/list-params";
import { LeadsView } from "@/features/crm/leads-view";

export const metadata: Metadata = { title: "Leads" };
export const dynamic = "force-dynamic";

const LEAD_TEMPERATURES: readonly LeadTemperature[] = ["hot", "warm", "cold", "unclassified"];
const LEAD_WORKFLOWS: readonly LeadWorkflowStatus[] = [
  "new",
  "assigned",
  "contacted",
  "interested",
  "follow_up_required",
  "qualified",
  "unreachable",
  "nurturing",
  "not_interested",
  "disqualified",
  "converted",
  "archived"
];
const LEAD_PRIORITIES: readonly LeadPriority[] = ["critical", "urgent", "high", "medium", "low", "none"];
const SORT_COLS = ["created_at", "updated_at", "next_follow_up_at", "company_name", "status", "temperature", "workflow_status", "priority"] as const;

export default async function LeadsPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requirePageAccess("/leads");
  const params = await searchParams;
  const pageSize = parsePageSizeParam(params.psize);
  const view = firstParam(params.view) === "board" ? "board" : "table";
  const page = parsePageParam(params.page);
  const search = firstParam(params.q);
  const temperature = oneOf(params.temp, LEAD_TEMPERATURES);
  const workflowStatus = oneOf(params.wstatus, LEAD_WORKFLOWS);
  const priority = oneOf(params.priority, LEAD_PRIORITIES);
  const tagId = firstParam(params.tag) || undefined;
  const source = firstParam(params.source) || undefined;
  const serviceId = firstParam(params.service) || undefined;
  const serviceCategoryId = firstParam(params.scat) || undefined;
  const archivedOnly = firstParam(params.archived) === "1" && view === "table";
  const sortBy = oneOf(params.sort, SORT_COLS) ?? "created_at";
  const sortOrder = firstParam(params.dir) === "asc" ? "asc" : "desc";

  const [listRes, boardCols, sourceSummary, availableTags, catalog] = await Promise.all([
    view === "table"
      ? LeadService.listLeads(ctx, {
          page,
          pageSize,
          search,
          temperature,
          workflowStatus,
          priority,
          tagId,
          source,
          serviceId,
          serviceCategoryId,
          archivedOnly,
          sortBy,
          sortOrder
        })
      : Promise.resolve({ items: [], total: 0, page: 1, pageSize, totalPages: 1 }),
    view === "board"
      ? LeadService.getLeadBoard(ctx, { search, temperature, priority, tagId })
      : Promise.resolve(null),
    ReportService.getLeadSourceReport(ctx),
    TagService.listTags(ctx),
    ServiceCatalogService.list(ctx, { selectable: true }).catch(() => ({ categories: [], uncategorised: [] }))
  ]);
  const serviceCategories = catalog.categories.map((c) => ({ id: c.id, name: c.name }));
  const serviceOptions = [
    ...catalog.categories.flatMap((c) => c.services.map((s) => ({ id: s.id, code: s.code, name: s.name, categoryId: c.id }))),
    ...catalog.uncategorised.map((s) => ({ id: s.id, code: s.code, name: s.name, categoryId: "" }))
  ];

  const personIds = new Set<string>();
  for (const l of listRes.items) {
    personIds.add(l.original_generator_id);
    personIds.add(l.current_handler_id);
  }
  for (const col of boardCols ?? []) {
    for (const l of col.items) {
      personIds.add(l.original_generator_id);
      personIds.add(l.current_handler_id);
    }
  }
  const namesMap = await UserService.getEmployeeNames(ctx, [...personIds]);
  const employeeNames = Object.fromEntries(namesMap.entries());

  const updateScope = getPermissionScope(ctx.actor, "lead:update");
  const canUpdate = canPerform(ctx.actor, "lead:update");
  const canAssign = updateScope === "all" || updateScope === "team";

  return (
    <LeadsView
      view={view}
      board={boardCols}
      leads={listRes.items}
      employeeNames={employeeNames}
      total={listRes.total}
      page={listRes.page}
      pageSize={listRes.pageSize}
      search={search}
      tempFilter={temperature ?? "all"}
      workflowFilter={workflowStatus ?? "all"}
      priorityFilter={priority ?? "all"}
      tagFilter={tagId ?? "all"}
      sourceFilter={source ?? "all"}
      serviceFilter={serviceId ?? "all"}
      serviceCategoryFilter={serviceCategoryId ?? "all"}
      serviceCategories={serviceCategories}
      serviceOptions={serviceOptions}
      archivedOnly={archivedOnly}
      sortBy={sortBy}
      sortOrder={sortOrder}
      sources={sourceSummary.map((s) => s.source).filter((s) => s !== "unknown")}
      availableTags={availableTags}
      canCreate={canPerform(ctx.actor, "lead:create")}
      canUpdate={canUpdate}
      canAssign={canAssign}
      canImport={canPerform(ctx.actor, "lead:import")}
      openCreateOnLoad={firstParam(params.create) === "1"}
    />
  );
}
