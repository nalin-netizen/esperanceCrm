import { LoadingRegion, PageHeaderSkeleton, Skeleton } from "@/components/skeletons";
import { Card, CardContent } from "@/components/ui/primitives";

export default function Loading() {
  return (
    <LoadingRegion label="Loading teams" className="space-y-6">
      <PageHeaderSkeleton actions={0} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <Card key={i}>
            <CardContent className="space-y-2.5 p-4">
              <div className="flex items-center justify-between">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-5 w-14" />
              </div>
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-3 w-48" />
              <Skeleton className="h-3 w-40" />
            </CardContent>
          </Card>
        ))}
      </div>
    </LoadingRegion>
  );
}
