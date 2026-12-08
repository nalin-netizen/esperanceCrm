import { TablePageSkeleton } from "@/components/skeletons";

export default function Loading() {
  return <TablePageSkeleton label="Loading employees" columns={6} actions={0} />;
}
