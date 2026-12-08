import { FormSkeleton, ListCardSkeleton, LoadingRegion, PageHeaderSkeleton, TabsSkeleton } from "@/components/skeletons";

/** Mirrors Inbox: header, Open/Archived tabs, capture form, item list. */
export default function Loading() {
  return (
    <LoadingRegion label="Loading your inbox" className="space-y-4">
      <PageHeaderSkeleton actions={1} />
      <TabsSkeleton tabs={2} />
      <FormSkeleton fields={1} columns={1} title={false} />
      <ListCardSkeleton rows={6} />
    </LoadingRegion>
  );
}