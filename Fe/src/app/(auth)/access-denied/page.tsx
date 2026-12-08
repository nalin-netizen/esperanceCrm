import type { Metadata } from "next";
import { AuthStatusPageContent } from "@/components/shared/auth-frame";

export const metadata: Metadata = { title: "Access Restricted" };

export default function AccessDeniedPage() {
  return (
    <AuthStatusPageContent
      title="Access Restricted"
      description="You don't have permission to access this page."
      actionLabel="Return to My Workspace"
      actionHref="/workspace"
    />
  );
}
