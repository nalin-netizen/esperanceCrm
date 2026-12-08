import { ListCardSkeleton, LoadingRegion, PageHeaderSkeleton, PaginationSkeleton, TabsSkeleton } from "@/components/skeletons";

/** Mirrors Notifications: header, All/Unread tabs, grouped lists, pagination. */
export default function Loading() {
  return (
    <LoadingRegion label="Loading notifications" className="space-y-6">
      <PageHeaderSkeleton actions={1} />
      <TabsSkeleton tabs={2} />
      <ListCardSkeleton rows={4} />
      <ListCardSkeleton rows={3} />
      <PaginationSkeleton />
    </LoadingRegion>
  );
}