import * as React from "react";
import { EsperanceLogo } from "@/components/shared/esperance-logo";
import { ThemeToggle } from "@/components/shared/theme-toggle";

import { ButtonLink } from "@/components/ui/button-link";

export function BrandedAuthBackdrop({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-background px-4 py-8 text-foreground">
      {/* Subtle static concentric geometric brand arcs using semantic theme tokens */}
      <svg
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 h-full w-full"
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
      >
        <circle cx="120" cy="840" r="340" fill="var(--auth-arc-fill)" stroke="var(--auth-arc-stroke)" strokeWidth="1" />
        <circle cx="120" cy="840" r="240" fill="none" stroke="var(--auth-arc-stroke)" strokeWidth="1" />
        <circle cx="1340" cy="70" r="320" fill="var(--auth-arc-fill)" stroke="var(--auth-arc-stroke)" strokeWidth="1" />
        <circle cx="1340" cy="70" r="220" fill="none" stroke="var(--auth-arc-stroke)" strokeWidth="1" />
      </svg>

      {/* Minimal theme toggle on auth screens */}
      <div className="fixed right-4 top-4 z-20 sm:right-6 sm:top-6">
        <ThemeToggle showLabel />
      </div>

      <div className="relative z-10 flex w-full flex-col items-center">
        {children}
        <p className="mt-6 text-center text-xs text-secondary-foreground">
          © {new Date().getFullYear()} Esperance Tech Pvt. Ltd.
        </p>
      </div>
    </div>
  );
}

export function AuthFrame({
  title,
  description,
  children
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <BrandedAuthBackdrop>
      <div className="w-full max-w-[400px] rounded-[10px] border border-border bg-card p-8 text-card-foreground shadow-[var(--shadow-sm)]">
        <div className="mb-6 flex flex-col items-center text-center">
          <EsperanceLogo />
          <p className="mt-2 text-xs font-medium uppercase tracking-[0.22em] text-secondary-foreground">
            Operating System
          </p>
          <h1 className="mt-5 text-[24px] font-semibold leading-tight tracking-tight text-foreground">
            {title}
          </h1>
          {description ? (
            <p className="mt-1.5 text-[13px] text-secondary-foreground">{description}</p>
          ) : null}
        </div>
        {children}
      </div>
    </BrandedAuthBackdrop>
  );
}

export function AuthStatusPageContent({
  title,
  description,
  actionLabel = "Back to Sign In",
  actionHref = "/login"
}: {
  title: string;
  description: string;
  actionLabel?: string;
  actionHref?: string;
}) {
  return (
    <AuthFrame title={title} description={description}>
      <div className="space-y-4">
        <ButtonLink href={actionHref} className="h-10 w-full">{actionLabel}</ButtonLink>
        <p className="text-center text-xs text-secondary-foreground">
          Need help accessing your account? Contact your administrator.
        </p>
      </div>
    </AuthFrame>
  );
}
