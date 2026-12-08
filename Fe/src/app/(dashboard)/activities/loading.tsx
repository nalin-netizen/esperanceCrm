import { TablePageSkeleton } from "@/components/skeletons";

export default function Loading() {
  return <TablePageSkeleton label="Loading activities" columns={6} actions={1} />;
}
