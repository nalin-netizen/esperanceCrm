import { KPIGridSkeleton, ListCardSkeleton, LoadingRegion, PageHeaderSkeleton } from "@/components/skeletons";

/** Mirrors My Workspace: greeting, quick add, summary tiles, work lists. */
export default function Loading() {
  return (
    <LoadingRegion label="Loading your workspace" className="space-y-6">
      <PageHeaderSkeleton actions={1} />
      <KPIGridSkeleton count={5} />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <ListCardSkeleton rows={5} />
        </div>
        <ListCardSkeleton rows={4} />
      </div>
    </LoadingRegion>
  );
}