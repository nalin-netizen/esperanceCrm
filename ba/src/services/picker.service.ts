/**
 * Type-to-search options for create forms (deal → client, proposal → deal,
 * interview → candidate, candidate → job opening).
 *
 * Each search reuses the permission-checked, scope-filtered list query of the
 * owning service, so a picker can never offer a record its user could not
 * already list. Results are a small, newest-first page (search in the
 * database), replacing pickers that preloaded a capped list into the browser.
 */
import { requirePermission } from "@ba/authorization";
import { AppError, sanitizePostgrestSearch } from "@ba/utils";
import { unwrapSupabaseError, type ServiceContext } from "./base";
import { ClientService } from "./client.service";
import { DealService } from "./deal.service";
import { HRService } from "./hr.service";
import { LeadService } from "./lead.service";
import { UserService } from "./user.service";

export const PICKER_KINDS = ["client", "deal", "candidate", "job_opening", "lead", "employee"] as const;
export type PickerKind = (typeof PICKER_KINDS)[number];

export interface PickerOption {
  value: string;
  label: string;
  /** Secondary text shown under the label. */
  hint?: string;
  /** Extra ids the form needs when this option is chosen (e.g. a client's lead_id). */
  meta?: Record<string, string | null>;
}

const PICKER_LIMIT = 20;

export function isPickerKind(value: string): value is PickerKind {
  return (PICKER_KINDS as readonly string[]).includes(value);
}

export class PickerService {
  static async search(ctx: ServiceContext, kind: PickerKind, rawQuery: string): Promise<PickerOption[]> {
    const search = rawQuery.trim().slice(0, 100);
    switch (kind) {
      case "client": {
        const res = await ClientService.listClients(ctx, { search, page: 1, pageSize: PICKER_LIMIT });
        return res.items.map((c) => {
          const id = c.id || (c as unknown as { client_id?: string }).client_id || "";
          return {
            value: id,
            label: `${c.client_code} · ${c.company_name}`,
            hint: c.status,
            meta: { leadId: c.lead_id ?? null }
          };
        });
      }
      case "deal": {
        const res = await DealService.listDealsPage(ctx, { search, page: 1, pageSize: PICKER_LIMIT });
        return res.items.map((d) => {
          const client = d.client as { company_name?: string } | null;
          return {
            value: String(d.id),
            label: `${String(d.deal_code)} · ${String(d.title)}`,
            hint: [client?.company_name, String(d.stage).replace(/_/g, " ")].filter(Boolean).join(" · "),
            meta: { clientId: d.client_id == null ? null : String(d.client_id) }
          };
        });
      }
      case "candidate": {
        const res = await HRService.listCandidatesPage(ctx, { search, page: 1, pageSize: PICKER_LIMIT });
        return res.items.map((c) => ({
          value: String(c.id),
          label: String(c.full_name),
          hint: `${String(c.email)} · ${String(c.stage)}`
        }));
      }
      case "job_opening": {
        const scope = requirePermission(ctx.actor, "hiring:read");
        let query = ctx.db
          .from("job_openings")
          .select("id, title, status, department")
          .order("created_at", { ascending: false })
          .limit(PICKER_LIMIT);
        if (scope === "team") {
          if (ctx.actor.teamId) {
            query = query.or(`hiring_manager_id.eq.${ctx.actor.userId},team_id.eq.${ctx.actor.teamId}`);
          } else {
            query = query.eq("hiring_manager_id", ctx.actor.userId);
          }
        }
        const q = search ? sanitizePostgrestSearch(search) : "";
        if (q) query = query.or(`title.ilike.%${q}%,department.ilike.%${q}%`);
        const res = await query;
        const rows = unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to search job openings");
        return (rows as Array<Record<string, unknown>>).map((o) => ({
          value: String(o.id),
          label: String(o.title),
          hint: [o.department, o.status].filter(Boolean).map(String).join(" · ")
        }));
      }
      case "lead": {
        const res = await LeadService.listLeads(ctx, { search, page: 1, pageSize: PICKER_LIMIT });
        return res.items.map((l) => ({
          value: l.id,
          label: `${l.lead_code} · ${l.company_name}`,
          hint: `${l.contact_name} · ${l.status}`,
          meta: { currentHandlerId: l.current_handler_id }
        }));
      }
      case "employee": {
        const rows = await UserService.listEmployees(ctx, { search, status: "active" });
        return (rows as Array<Record<string, unknown>>).slice(0, PICKER_LIMIT).map((e) => ({
          value: String(e.id),
          label: `${String(e.full_name)} (${String(e.employee_code)})`,
          hint: `${String(e.role).replace(/_/g, " ")}${e.department ? ` · ${String(e.department)}` : ""}`
        }));
      }
      default:
        throw new AppError("VALIDATION_ERROR", "Unknown picker.", 400);
    }
  }
}
