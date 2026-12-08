"use client";

import * as React from "react";
import {
  LEAD_TEMPERATURE_META,
  PRIORITY_META,
  resolveSemanticStatus,
  type StatusDomain
} from "@esperance/ba/shared-core";
import { LeadTemperatureBadge, PriorityBadge, StatusBadge } from "@/components/shared/semantic-badges";
import { SelectNative } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

export function StatusSelector({
  domain,
  options,
  value,
  onChange,
  disabled = false,
  ariaLabel = "Select status",
  className,
  showBadgePreview = true
}: {
  domain: StatusDomain;
  options: ReadonlyArray<{ value: string; label?: string; disabled?: boolean }>;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  showBadgePreview?: boolean;
}) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      {showBadgePreview ? <StatusBadge value={value} domain={domain} /> : null}
      <SelectNative
        aria-label={ariaLabel}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 text-xs"
      >
        {options.map((opt) => {
          const resolved = resolveSemanticStatus(opt.value, domain);
          return (
            <option key={opt.value} value={opt.value} disabled={opt.disabled}>
              {opt.label ?? resolved.label}
            </option>
          );
        })}
      </SelectNative>
    </div>
  );
}

export function PrioritySelector({
  value,
  onChange,
  disabled = false,
  ariaLabel = "Select priority",
  className,
  showBadgePreview = true
}: {
  value: string;
  onChange: (priority: "critical" | "high" | "medium" | "low" | "none") => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  showBadgePreview?: boolean;
}) {
  const keys = ["critical", "high", "medium", "low", "none"] as const;
  return (
    <div className={cn("flex items-center gap-2", className)}>
      {showBadgePreview ? <PriorityBadge priority={value} /> : null}
      <SelectNative
        aria-label={ariaLabel}
        value={value === "urgent" ? "critical" : value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as "critical" | "high" | "medium" | "low" | "none")}
        className="h-8 text-xs"
      >
        {keys.map((k) => (
          <option key={k} value={k}>
            {PRIORITY_META[k].label}
          </option>
        ))}
      </SelectNative>
    </div>
  );
}

export function TemperatureSelector({
  value,
  onChange,
  disabled = false,
  ariaLabel = "Select lead temperature",
  className,
  showBadgePreview = true
}: {
  value: string;
  onChange: (temp: "hot" | "warm" | "cold" | "unclassified") => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  showBadgePreview?: boolean;
}) {
  const keys = ["hot", "warm", "cold", "unclassified"] as const;
  return (
    <div className={cn("flex items-center gap-2", className)}>
      {showBadgePreview ? <LeadTemperatureBadge temperature={value} compact /> : null}
      <SelectNative
        aria-label={ariaLabel}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as "hot" | "warm" | "cold" | "unclassified")}
        className="h-8 text-xs"
      >
        {keys.map((k) => (
          <option key={k} value={k}>
            {LEAD_TEMPERATURE_META[k].label}
          </option>
        ))}
      </SelectNative>
    </div>
  );
}
