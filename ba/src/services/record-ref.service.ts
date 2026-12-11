import type { ServiceContext } from "./base";
import { classifyRecordParam, type RecordKind } from "../config/terminology";

/**
 * Turns the record segment of a URL (a reference code such as "esp-e-0005",
 * or a legacy UUID) into the internal UUID the services work with.
 *
 * This only finds the id. It is not an access check: callers must still load
 * the record through its normal service method, which applies the full
 * permission rules. Lookups run with the employee's own database client, so
 * Row Level Security applies here too, and they select only the id column.
 */
export type ResolvedRecordParam =
  | { status: "found"; id: string; viaLegacyId: boolean }
  | { status: "not_found" };

const CODE_SOURCES: Record<RecordKind, Array<{ table: string; idColumn: string; codeColumn: string }>> = {
  employee: [{ table: "profiles", idColumn: "id", codeColumn: "employee_code" }],
  lead: [{ table: "leads", idColumn: "id", codeColumn: "lead_code" }],
  deal: [{ table: "deals", idColumn: "id", codeColumn: "deal_code" }],
  client: [
    { table: "clients", idColumn: "id", codeColumn: "client_code" },
    // Employees with attribution-only access cannot read the clients table but
    // may see their own clients through this view.
    { table: "v_client_attribution", idColumn: "client_id", codeColumn: "client_code" }
  ]
};

export class RecordRefService {
  static async resolve(ctx: ServiceContext, kind: RecordKind, rawParam: string): Promise<ResolvedRecordParam> {
    const param = classifyRecordParam(kind, rawParam);
    if (param.type === "invalid") return { status: "not_found" };
    if (param.type === "uuid") return { status: "found", id: param.id, viaLegacyId: true };

    for (const source of CODE_SOURCES[kind]) {
      const res = await ctx.db
        .from(source.table)
        .select(source.idColumn)
        .eq(source.codeColumn, param.code)
        .maybeSingle<Record<string, unknown>>();
      const id = res.data?.[source.idColumn];
      if (!res.error && typeof id === "string") return { status: "found", id, viaLegacyId: false };
    }
    return { status: "not_found" };
  }
}
