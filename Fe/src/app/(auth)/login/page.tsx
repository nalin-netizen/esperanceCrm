"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";
import { loginSchema } from "@esperance/ba/shared-core";
import { AuthFrame } from "@/components/shared/auth-frame";
import { Button, FormField, Input } from "@/components/ui/primitives";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  const [fieldErrors, setFieldErrors] = React.useState<{ email?: string; password?: string }>({});
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;

    setErrorMsg(null);
    setFieldErrors({});

    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      const flat = parsed.error.flatten().fieldErrors;
      setFieldErrors({
        email: flat.email?.[0],
        password: flat.password?.[0]
      });
      setErrorMsg(parsed.error.issues[0]?.message || "Please verify your sign-in details.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data)
      });
      const data = await res.json();

      if (!res.ok) {
        if (data.error?.code === "ACCOUNT_DISABLED") {
          router.push("/account-disabled");
          return;
        }
        setErrorMsg(data.error?.message || "Invalid work email or password.");
        setLoading(false);
        return;
      }

      // Hard navigation discards any stale unauthenticated/previous-user client
      // router cache and lands directly on the authorized role dashboard.
      window.location.replace(data.redirectTo || "/dashboard");
    } catch {
      setErrorMsg("Unable to reach the authentication server. Please try again.");
      setLoading(false);
    }
  };

  return (
    <AuthFrame title="Welcome back" description="Sign in to your workspace">
      <div className="space-y-5">
        {errorMsg ? (
          <div
            role="alert"
            className="rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-xs text-[var(--danger)]"
          >
            {errorMsg}
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <FormField label="Work email" htmlFor="eos-work-email" error={fieldErrors.email}>
            <Input
              id="eos-work-email"
              type="email"
              autoComplete="email"
              required
              disabled={loading}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (fieldErrors.email) setFieldErrors((p) => ({ ...p, email: undefined }));
              }}
              placeholder="Enter your work email"
              className="h-10"
            />
          </FormField>

          <FormField label="Password" htmlFor="eos-password" error={fieldErrors.password}>
            <div className="relative">
              <Input
                id="eos-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                required
                disabled={loading}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (fieldErrors.password) setFieldErrors((p) => ({ ...p, password: undefined }));
                }}
                placeholder="Enter your password"
                className="h-10 pr-10"
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-2.5 top-2.5 rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </FormField>

          <div className="-mt-1 text-right">
            <Link
              href="/forgot-password"
              className="text-xs text-secondary-foreground underline-offset-4 hover:underline"
            >
              Forgot password?
            </Link>
          </div>

          <Button type="submit" disabled={loading} className="h-10 w-full text-sm font-medium">
            {loading ? "Signing in..." : "Sign in"}
          </Button>
        </form>

        <div className="space-y-1 pt-1 text-center">
          <p className="text-xs text-secondary-foreground">
            Need help accessing your account? Contact your administrator.
          </p>
          <p className="text-xs text-muted-foreground">
            Authorized Esperance employees only
          </p>
        </div>
      </div>
    </AuthFrame>
  );
}
