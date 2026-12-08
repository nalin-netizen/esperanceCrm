import { DocumentListSkeleton, LoadingRegion, PageHeaderSkeleton, PaginationSkeleton, TabsSkeleton } from "@/components/skeletons";

/** Mirrors the Transfers workspace: header, status tabs, transfer cards, pagination. */
export default function Loading() {
  return (
    <LoadingRegion label="Loading client transfers" className="space-y-5">
      <PageHeaderSkeleton actions={1} />
      <TabsSkeleton tabs={6} />
      <DocumentListSkeleton rows={4} />
      <PaginationSkeleton />
    </LoadingRegion>
  );
}