import type { Metadata } from "next";
import { AuthStatusPageContent } from "@/components/shared/auth-frame";

export const metadata: Metadata = { title: "Session Expired" };

export default function SessionExpiredPage() {
  return (
    <AuthStatusPageContent
      title="Session expired"
      description="Your authentication session timed out for security. Sign in again to continue your work."
      actionLabel="Sign in again"
    />
  );
}
