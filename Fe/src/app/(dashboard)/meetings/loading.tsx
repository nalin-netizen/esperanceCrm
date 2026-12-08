import { ListCardSkeleton, LoadingRegion, PageHeaderSkeleton, PaginationSkeleton, TabsSkeleton } from "@/components/skeletons";

/** Mirrors the Meetings workspace: header, status tabs, meeting list, pagination. */
export default function Loading() {
  return (
    <LoadingRegion label="Loading meetings" className="space-y-5">
      <PageHeaderSkeleton actions={1} />
      <TabsSkeleton tabs={6} />
      <ListCardSkeleton rows={6} />
      <PaginationSkeleton />
    </LoadingRegion>
  );
}