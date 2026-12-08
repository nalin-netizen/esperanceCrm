import { ChartSkeleton, ListCardSkeleton, LoadingRegion, PageHeaderSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <LoadingRegion label="Loading reports" className="space-y-6">
      <PageHeaderSkeleton actions={0} />
      <div className="grid gap-4 lg:grid-cols-3">
        <ListCardSkeleton rows={2} />
        <ListCardSkeleton rows={2} />
        <ListCardSkeleton rows={2} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <ChartSkeleton />
        <ChartSkeleton />
      </div>
    </LoadingRegion>
  );
}
