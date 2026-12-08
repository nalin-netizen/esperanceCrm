import type { Metadata } from "next";
import { AuthStatusPageContent } from "@/components/shared/auth-frame";

export const metadata: Metadata = { title: "Page Not Found" };

export default function NotFoundPage() {
  return (
    <AuthStatusPageContent
      title="Page not found"
      description="The page or record you requested could not be found. Check the address or return to your workspace."
      actionLabel="Return to Dashboard"
      actionHref="/dashboard"
    />
  );
}
