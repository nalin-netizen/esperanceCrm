import type { Metadata } from "next";
import { AuditService, formatDateTime, humanizeValue, ROLE_SHORT_LABELS, type AppRole } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { parsePageParam, parsePageSizeParam } from "@/lib/list-params";
import { PageHeader } from "@/components/shared/kpi-card";
import { Pagination } from "@/components/tables/pagination-bar";
import { Table, TableBody, TableCell, TableContainer, TableHead, TableHeader, TableRow } from "@/components/tables/table";
import { Badge, EmptyState } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Audit Logs" };
export const dynamic = "force-dynamic";

export default async function AuditLogsPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireServiceContext({ requiredAction: "audit:read" });
  const params = await searchParams;
  const pageSize = parsePageSizeParam(params.psize);
  const page = parsePageParam(params.page);
  const res = await AuditService.list(ctx, { page, pageSize });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Audit Logs"
        description="Chronological record of role changes, client transfers, ownership updates, deal closures, imports, and HR document approvals."
      />
      {res.items.length === 0 ? (
        <EmptyState
          title={page > 1 ? "No audit logs on this page" : "No audit logs recorded"}
          description={page > 1 ? "Go back to an earlier page." : "Sensitive business actions appear here automatically."}
        />
      ) : (
        <TableContainer>
          <Table>
            <TableHeader>
              <tr>
                <TableHead>Recorded At</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Record Type</TableHead>
                <TableHead>Performed By</TableHead>
                <TableHead>Notes / Reason</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {res.items.map((log: Record<string, unknown>) => {
                const reason = log.reason ? String(log.reason) : "";
                const roleKey = String(log.actor_role || "system") as AppRole;
                const roleLabel = ROLE_SHORT_LABELS[roleKey] ?? humanizeValue(String(log.actor_role || "system"));
                return (
                  <TableRow key={String(log.id)}>
                    <TableCell className="whitespace-nowrap tabular-nums text-secondary-foreground">
                      {formatDateTime(String(log.created_at))}
                    </TableCell>
                    <TableCell className="font-mono text-[13px] font-medium">{String(log.action)}</TableCell>
                    <TableCell>{humanizeValue(String(log.entity_type))}</TableCell>
                    <TableCell>
                      <Badge tone="neutral">{roleLabel}</Badge>
                    </TableCell>
                    <TableCell className="max-w-[360px] text-secondary-foreground">
                      <span className="line-clamp-2" title={reason || undefined}>{reason || "—"}</span>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      <Pagination page={res.page} pageSize={res.pageSize} total={res.total} />
    </div>
  );
}
