import { BoardSkeleton } from "@/components/skeletons";

/** Mirrors redesigned Trello Board workspace. */
export default function Loading() {
  return <BoardSkeleton columns={4} />;
}
