"use client";

import * as React from "react";
import { Building2, Clock, Coffee, Home, Laptop, MapPin, MinusCircle, Plane, ShieldOff, Timer } from "lucide-react";
import type {
  AttendanceStatus,
  AvailabilityStatus,
  PresenceStatus,
  WorkLocationStatus
} from "@esperance/ba/shared-core";
import { StatusBadge } from "@/components/shared/kpi-card";
import { cn, formatIstTimeLabel, formatMinutesLabel } from "@/lib/utils";

export { formatIstTimeLabel, formatMinutesLabel };

const PRESENCE_DOT_STYLES: Record<PresenceStatus, string> = {
  online: "bg-[var(--success)] ring-[var(--card)]",
  away: "bg-[var(--warning)] ring-[var(--card)]",
  offline: "bg-[var(--muted-foreground)]/60 ring-[var(--card)]"
};

export function PresenceDot({
  status,
  size = "sm",
  className
}: {
  status: PresenceStatus | string;
  size?: "sm" | "md";
  className?: string;
}) {
  const key = (status === "online" || status === "away" ? status : "offline") as PresenceStatus;
  return (
    <span
      title={key === "online" ? "Online" : key === "away" ? "Away" : "Offline"}
      aria-label={key === "online" ? "Online" : key === "away" ? "Away" : "Offline"}
      className={cn(
        "inline-block shrink-0 rounded-full ring-2",
        size === "sm" ? "h-2.5 w-2.5" : "h-3 w-3",
        PRESENCE_DOT_STYLES[key],
        className
      )}
    />
  );
}

export function EmployeeAvatar({
  name,
  avatarFileId,
  presence = "offline",
  showPresence = true,
  size = "md",
  className
}: {
  name: string;
  avatarFileId?: string | null;
  presence?: PresenceStatus | string;
  showPresence?: boolean;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const initials = name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");

  const sizeClass =
    size === "sm" ? "h-7 w-7 text-[11px]" : size === "lg" ? "h-12 w-12 text-base" : "h-9 w-9 text-xs";

  return (
    <span className={cn("relative inline-flex shrink-0", className)}>
      <span
        aria-hidden="true"
        className={cn(
          "flex items-center justify-center overflow-hidden rounded-full bg-accent font-semibold text-accent-foreground",
          sizeClass
        )}
      >
        {avatarFileId ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={`/api/files/avatar?fileId=${encodeURIComponent(avatarFileId)}`}
            alt={name}
            className="h-full w-full object-cover"
          />
        ) : (
          initials || "?"
        )}
      </span>
      {showPresence ? (
        <PresenceDot
          status={presence}
          size={size === "lg" ? "md" : "sm"}
          className="absolute -bottom-0.5 -right-0.5"
        />
      ) : null}
    </span>
  );
}

export function PresenceBadge({ value }: { value: PresenceStatus | string }) {
  return <StatusBadge value={value} domain="presence" />;
}

export function AttendanceStatusBadge({ value }: { value: AttendanceStatus | string }) {
  return <StatusBadge value={value} domain="attendance" />;
}

const LOCATION_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  in_office: Building2,
  work_from_home: Home,
  out_of_office: Laptop,
  client_location: MapPin,
  on_leave: Plane,
  not_confirmed: Clock
};

export function WorkLocationBadge({ value }: { value: WorkLocationStatus | string }) {
  const Icon = LOCATION_ICONS[value] ?? Clock;
  return (
    <span className="inline-flex items-center gap-1">
      <Icon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
      <StatusBadge value={value} domain="work_location" />
    </span>
  );
}

const AVAIL_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  available: Clock,
  busy: Timer,
  in_meeting: Laptop,
  on_break: Coffee,
  do_not_disturb: MinusCircle,
  checked_out: ShieldOff,
  unavailable: ShieldOff
};

export function AvailabilityBadge({ value }: { value: AvailabilityStatus | string }) {
  const Icon = AVAIL_ICONS[value] ?? Clock;
  return (
    <span className="inline-flex items-center gap-1">
      <Icon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
      <StatusBadge value={value} domain="availability" />
    </span>
  );
}

export function WorkingHoursChip({
  netMinutes,
  breakMinutes,
  isCheckedIn
}: {
  netMinutes: number;
  breakMinutes?: number;
  isCheckedIn?: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium tabular-nums",
        isCheckedIn
          ? "border-[var(--success)]/40 bg-[var(--success)]/10 text-[var(--success)]"
          : "border-border bg-muted/60 text-foreground"
      )}
    >
      <Timer className="h-3 w-3" aria-hidden="true" />
      {formatMinutesLabel(netMinutes)}
      {typeof breakMinutes === "number" && breakMinutes > 0 ? (
        <span className="text-[11px] text-muted-foreground">({breakMinutes}m break)</span>
      ) : null}
    </span>
  );
}
