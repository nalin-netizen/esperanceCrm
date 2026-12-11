"use client";

import * as React from "react";
import Link from "next/link";
import { Mail } from "lucide-react";
import { forgotPasswordSchema } from "@esperance/ba/shared-core";
import { AuthFrame } from "@/components/shared/auth-frame";
import { Button, FormField, Input } from "@/components/ui/primitives";

const LINK_ERRORS: Record<string, string> = {
  expired: "That reset link has expired or was already used. Request a new one below.",
  invalid:
    "That reset link could not be used. Open it in the same browser where you requested it, or request a new one below."
};

export default function ForgotPasswordPage() {
  const [email, setEmail] = React.useState("");
  const [fieldError, setFieldError] = React.useState<string | undefined>();
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [sentMsg, setSentMsg] = React.useState<string | null>(null);
  const [sending, setSending] = React.useState(false);

  React.useEffect(() => {
    const status = new URLSearchParams(window.location.search).get("status");
    if (status && LINK_ERRORS[status]) setErrorMsg(LINK_ERRORS[status]);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;
    setErrorMsg(null);
    setFieldError(undefined);

    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message || "Please enter a valid work email address.";
      setFieldError(msg);
      setErrorMsg(msg);
      return;
    }

    setSending(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.error?.message || "Unable to send the reset link. Please try again.");
        return;
      }
      setSentMsg(data.message || "If that email belongs to an active EOS account, a reset link is on its way.");
    } catch {
      setErrorMsg("Unable to reach the server. Please try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <AuthFrame
      title="Reset your password"
      description="Enter your work email and we'll send you a link to choose a new password."
    >
      <div className="space-y-5">
        {errorMsg ? (
          <div
            role="alert"
            className="rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-xs text-[var(--danger)]"
          >
            {errorMsg}
          </div>
        ) : null}

        {sentMsg ? (
          <div
            role="status"
            className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3.5 py-3 text-xs text-secondary-foreground"
          >
            <p>{sentMsg}</p>
            <p className="mt-2 text-muted-foreground">
              Open the link in this same browser. It works once and expires after a short time.
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <FormField label="Work email" htmlFor="reset-email" error={fieldError}>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <Input
                  id="reset-email"
                  type="email"
                  autoComplete="email"
                  required
                  disabled={sending}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (fieldError) setFieldError(undefined);
                  }}
                  placeholder="Enter your work email"
                  className="h-10 pl-9"
                />
              </div>
            </FormField>
            <Button type="submit" disabled={sending} className="h-10 w-full text-sm font-medium">
              {sending ? "Sending link..." : "Send reset link"}
            </Button>
          </form>
        )}

        <p className="text-center text-xs">
          <Link href="/login" className="text-secondary-foreground underline-offset-4 hover:underline">
            Back to sign in
          </Link>
        </p>
      </div>
    </AuthFrame>
  );
}
