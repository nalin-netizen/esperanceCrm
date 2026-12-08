import type { Metadata } from "next";
import { AuthStatusPageContent } from "@/components/shared/auth-frame";

export const metadata: Metadata = { title: "Account Disabled" };

export default function AccountDisabledPage() {
  return (
    <AuthStatusPageContent
      title="Account disabled"
      description="This employee account has been deactivated or offboarded. Historical attribution remains preserved. Contact HR or Admin for assistance."
      actionLabel="Back to Sign In"
    />
  );
}
