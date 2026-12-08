import { TablePageSkeleton } from "@/components/skeletons";

export default function Loading() {
  return <TablePageSkeleton label="Loading audit logs" columns={5} rows={12} actions={0} />;
}
