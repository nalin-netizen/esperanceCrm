import { KanbanSkeleton, KPIGridSkeleton, LoadingRegion, PageHeaderSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <LoadingRegion label="Loading recruitment" className="space-y-6">
      <PageHeaderSkeleton actions={2} />
      <KPIGridSkeleton count={4} />
      <KanbanSkeleton columns={5} />
    </LoadingRegion>
  );
}
