import { FormSkeleton, KPIGridSkeleton, LoadingRegion, PageHeaderSkeleton, TableSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <LoadingRegion label="Loading daily updates" className="space-y-6">
      <PageHeaderSkeleton actions={0} />
      <KPIGridSkeleton count={4} />
      <FormSkeleton fields={4} columns={1} />
      <TableSkeleton columns={5} rows={6} toolbar={false} pagination={false} />
    </LoadingRegion>
  );
}
