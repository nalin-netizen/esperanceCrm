import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Renders the Esperance wordmark when expanded and the official standalone
 * square mark (`/favicon.png`) when the sidebar rail is collapsed.
 */
export function EsperanceLogo({
  compact = false,
  className
}: {
  compact?: boolean;
  className?: string;
}) {
  if (compact) {
    return (
      <div
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-transparent bg-card p-1 dark:border-border",
          className
        )}
        aria-label="Esperance"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/favicon.png"
          alt="Esperance"
          width={24}
          height={24}
          className="h-6 w-6 object-contain"
        />
      </div>
    );
  }

  return (
    <div
      className={cn(
        "inline-flex items-center rounded-[6px] border border-transparent bg-white px-2 py-1 dark:border-border",
        className
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/esperance-logo.webp"
        alt="Esperance Tech Pvt. Ltd."
        width={148}
        height={29}
        className="h-7 w-auto object-contain"
      />
    </div>
  );
}
