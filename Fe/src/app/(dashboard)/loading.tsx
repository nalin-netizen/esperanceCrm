import { TablePageSkeleton } from "@/components/skeletons";

/**
 * Fallback for any dashboard route without its own loading.tsx. Rendered inside
 * the persistent AppShell, so the sidebar and header stay visible while the
 * destination page streams in.
 */
export default function DashboardGroupLoading() {
  return <TablePageSkeleton label="Loading page" />;
}
