import { KanbanSkeleton, LoadingRegion, PageHeaderSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <LoadingRegion label="Loading deal pipeline" className="space-y-6">
      <PageHeaderSkeleton actions={1} />
      <KanbanSkeleton columns={5} />
    </LoadingRegion>
  );
}
