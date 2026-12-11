"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Lock } from "lucide-react";
import { toast } from "sonner";
import { changePasswordFormSchema } from "@esperance/ba/shared-core";
import { AuthFrame } from "@/components/shared/auth-frame";
import { Button, FormField, Input } from "@/components/ui/primitives";

export default function ChangePasswordPage() {
  const router = useRouter();
  const [newPassword, setNewPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [showPw, setShowPw] = React.useState(false);
  const [fieldErrors, setFieldErrors] = React.useState<{ newPassword?: string; confirmPassword?: string }>({});
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [isReset, setIsReset] = React.useState(false);

  React.useEffect(() => {
    setIsReset(new URLSearchParams(window.location.search).get("reason") === "reset");
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    setErrorMsg(null);
    setFieldErrors({});

    const parsed = changePasswordFormSchema.safeParse({ newPassword, confirmPassword });
    if (!parsed.success) {
      const flat = parsed.error.flatten().fieldErrors;
      setFieldErrors({
        newPassword: flat.newPassword?.[0],
        confirmPassword: flat.confirmPassword?.[0]
      });
      setErrorMsg(parsed.error.issues[0]?.message || "Password does not meet security requirements.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data)
      });
      const data = await res.json();
      if (res.status === 401) {
        router.push("/session-expired");
        return;
      }
      if (!res.ok) {
        throw new Error(data.error?.message || "Unable to update password.");
      }
      toast.success("Password updated. Redirecting to your workspace.");
      window.location.replace(data.redirectTo || "/dashboard");
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unable to update password.";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <AuthFrame
      title={isReset ? "Choose a new password" : "Set your new password"}
      description={
        isReset
          ? "Your reset link was accepted. Choose a new password to finish signing in."
          : "Your administrator assigned a temporary password. Choose a personal password before entering your workspace."
      }
    >
      {errorMsg ? (
        <div
          role="alert"
          className="mb-4 rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger)]"
        >
          {errorMsg}
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <FormField
          label="New Password"
          htmlFor="new-password"
          required
          error={fieldErrors.newPassword}
          hint="At least 6 characters with uppercase, lowercase, and a number. A longer passphrase is safer."
        >
          <div className="relative">
            <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              id="new-password"
              type={showPw ? "text" : "password"}
              autoComplete="new-password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Enter new password"
              className="pl-9 pr-9"
            />
            <button
              type="button"
              onClick={() => setShowPw((s) => !s)}
              aria-label={showPw ? "Hide password" : "Show password"}
              className="absolute right-2.5 top-2 rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </FormField>

        <FormField
          label="Confirm Password"
          htmlFor="confirm-password"
          required
          error={fieldErrors.confirmPassword}
        >
          <Input
            id="confirm-password"
            type={showPw ? "text" : "password"}
            autoComplete="new-password"
            required
            minLength={6}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Re-enter new password"
          />
        </FormField>

        <Button type="submit" disabled={saving} className="w-full">
          {saving ? "Updating password..." : "Update password & continue"}
        </Button>
      </form>
    </AuthFrame>
  );
}
