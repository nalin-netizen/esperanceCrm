import { TablePageSkeleton } from "@/components/skeletons";

export default function Loading() {
  return <TablePageSkeleton label="Loading proposals" columns={6} actions={1} />;
}
