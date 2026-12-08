import { Suspense } from "react";
import type { Metadata } from "next";
import { requireServiceContext } from "@/lib/supabase/server";
import { RoleDashboardView } from "@/features/dashboard/role-dashboards";
import { PerformanceSnapshotCard } from "@/features/performance/performance-snapshot-card";
import { ListCardSkeleton } from "@/components/skeletons";

export const metadata: Metadata = { title: "Operations Dashboard" };
export const dynamic = "force-dynamic";

export default async function OperationsDashboardPage() {
  const ctx = await requireServiceContext({ allowedRoles: ["ops_manager"] });
  return (
    <div className="space-y-6">
      <RoleDashboardView ctx={ctx} />
      <Suspense fallback={<ListCardSkeleton rows={3} />}>
        <PerformanceSnapshotCard ctx={ctx} />
      </Suspense>
    </div>
  );
}
