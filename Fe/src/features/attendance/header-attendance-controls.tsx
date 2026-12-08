"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Building2,
  CheckCircle2,
  ChevronDown,
  Clock,
  Coffee,
  Home,
  Laptop,
  LogIn,
  MapPin,
  Play,
  Square
} from "lucide-react";
import type {
  AvailabilityStatus,
  PresenceStatus,
  WorkLocationStatus
} from "@esperance/ba/shared-core";
import { toast } from "sonner";
import {
  AvailabilityBadge,
  EmployeeAvatar,
  formatMinutesLabel,
  PresenceBadge,
  WorkLocationBadge
} from "@/components/shared/attendance-presence";
import { Button } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

export interface HeaderTodaySummary {
  liveDurations: {
    grossMinutes: number;
    breakMinutes: number;
    netMinutes: number;
    hasOpenInterval: boolean;
    hasOpenBreak: boolean;
  };
  statusState: {
    presenceStatus: PresenceStatus;
    workLocation: WorkLocationStatus;
    availabilityStatus: AvailabilityStatus;
    availabilityOverride: string | null;
    manualStatusNote: string | null;
    isCheckedIn: boolean;
    onBreak: boolean;
  };
}

const LOCATION_OPTIONS: Array<{ value: WorkLocationStatus; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { value: "in_office", label: "In Office", icon: Building2 },
  { value: "work_from_home", label: "Work From Home", icon: Home },
  { value: "client_location", label: "Client Location", icon: MapPin },
  { value: "out_of_office", label: "Out of Office", icon: Laptop }
];

const AVAILABILITY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "auto", label: "Automatic (from schedule/break)" },
  { value: "available", label: "Available" },
  { value: "busy", label: "Busy" },
  { value: "in_meeting", label: "In a Meeting" },
  { value: "do_not_disturb", label: "Do Not Disturb" }
];

export function HeaderAttendanceControls({
  fullName
}: {
  fullName: string;
}) {
  const router = useRouter();
  const [summary, setSummary] = React.useState<HeaderTodaySummary | null>(null);
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [selectedLoc, setSelectedLoc] = React.useState<WorkLocationStatus>("in_office");
  const lastActivityRef = React.useRef<number>(Date.now());
  const menuRef = React.useRef<HTMLDivElement>(null);

  const loadSummary = React.useCallback(async () => {
    try {
      const res = await fetch("/api/attendance/today", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as HeaderTodaySummary;
      setSummary(data);
      if (data.statusState.workLocation && data.statusState.workLocation !== "not_confirmed" && data.statusState.workLocation !== "on_leave") {
        setSelectedLoc(data.statusState.workLocation);
      }
    } catch {
      // Ignore silent background failure
    }
  }, []);

  React.useEffect(() => {
    void loadSummary();
    const onExternalUpdate = () => {
      void loadSummary();
    };
    window.addEventListener("eos:attendance-updated", onExternalUpdate);
    return () => window.removeEventListener("eos:attendance-updated", onExternalUpdate);
  }, [loadSummary]);

  // Passive activity timestamps + 60s presence heartbeat (no keystroke logging!)
  React.useEffect(() => {
    const bump = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener("pointerdown", bump, { passive: true });
    window.addEventListener("keydown", bump, { passive: true });
    window.addEventListener("focus", bump);

    const sendHeartbeat = async () => {
      const isIdle = document.visibilityState === "hidden" || Date.now() - lastActivityRef.current > 5 * 60 * 1000;
      try {
        const res = await fetch("/api/presence/heartbeat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isIdle })
        });
        if (res.ok) {
          const json = (await res.json()) as { statusState?: HeaderTodaySummary["statusState"] };
          if (json.statusState) {
            setSummary((prev) => (prev ? { ...prev, statusState: { ...prev.statusState, ...json.statusState } } : prev));
          }
        }
      } catch {
        // Non-blocking heartbeat
      }
    };

    void sendHeartbeat();
    const timer = window.setInterval(sendHeartbeat, 60_000);
    return () => {
      window.removeEventListener("pointerdown", bump);
      window.removeEventListener("keydown", bump);
      window.removeEventListener("focus", bump);
      window.clearInterval(timer);
    };
  }, []);

  React.useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const runAction = async (payload: Record<string, unknown>, successMsg: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/attendance/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const json = (await res.json()) as { summary?: HeaderTodaySummary; error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message || "Unable to update attendance.");
      if (json.summary) setSummary(json.summary);
      toast.success(successMsg);
      window.dispatchEvent(new CustomEvent("eos:attendance-updated"));
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update attendance.");
    } finally {
      setBusy(false);
    }
  };

  const updateStatusPref = async (patch: Record<string, unknown>, successMsg: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/presence/heartbeat", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch)
      });
      const json = (await res.json()) as { statusState?: HeaderTodaySummary["statusState"]; error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message || "Unable to update status.");
      if (json.statusState) {
        setSummary((prev) => (prev ? { ...prev, statusState: { ...prev.statusState, ...json.statusState } } : prev));
      }
      toast.success(successMsg);
      window.dispatchEvent(new CustomEvent("eos:attendance-updated"));
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to update status.");
    } finally {
      setBusy(false);
    }
  };

  const isCheckedIn = Boolean(summary?.statusState.isCheckedIn);
  const onBreak = Boolean(summary?.statusState.onBreak);
  const presence = summary?.statusState.presenceStatus ?? "online";
  const netMinutes = summary?.liveDurations.netMinutes ?? 0;

  return (
    <div className="relative flex items-center gap-1.5" ref={menuRef}>
      {!isCheckedIn ? (
        <Button
          type="button"
          size="sm"
          variant="primary"
          disabled={busy}
          onClick={() => runAction({ action: "check_in", workLocation: selectedLoc }, "Checked in for today.")}
          className="h-8 gap-1.5 px-2.5 text-xs"
          aria-label="Check In"
        >
          <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden lg:inline">Check In</span>
        </Button>
      ) : null}

      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="Attendance & availability status"
        aria-expanded={open}
        className={cn(
          "inline-flex h-8 items-center gap-1.5 rounded-[6px] border px-2 text-xs transition-colors",
          isCheckedIn
            ? onBreak
              ? "border-[var(--warning)]/40 bg-[var(--warning)]/10 text-foreground hover:bg-[var(--warning)]/20"
              : "border-[var(--success)]/40 bg-[var(--success)]/10 text-foreground hover:bg-[var(--success)]/20"
            : "border-border bg-card text-foreground hover:bg-[var(--hover-bg)]"
        )}
      >
        <span
          className={cn(
            "h-2 w-2 rounded-full",
            presence === "online" ? "bg-[var(--success)]" : presence === "away" ? "bg-[var(--warning)]" : "bg-muted-foreground"
          )}
        />
        <span className="hidden md:inline tabular-nums">
          {onBreak ? "On Break" : isCheckedIn ? `In · ${formatMinutesLabel(netMinutes)}` : "Status"}
        </span>
        <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Attendance and availability controls"
          className="absolute right-0 top-10 z-50 w-72 rounded-[10px] border border-border bg-card p-3.5 shadow-lg"
        >
          <div className="flex items-center gap-2.5 border-b border-border pb-3">
            <EmployeeAvatar name={fullName} presence={presence} size="md" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-foreground">{fullName}</p>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <PresenceBadge value={presence} />
                <AvailabilityBadge value={summary?.statusState.availabilityStatus ?? "checked_out"} />
              </div>
            </div>
          </div>

          <div className="mt-3 space-y-2.5">
            <div className="flex items-center justify-between rounded-[6px] bg-muted/60 px-2.5 py-2 text-xs">
              <span className="text-muted-foreground">Net today</span>
              <span className="font-semibold tabular-nums text-foreground">{formatMinutesLabel(netMinutes)}</span>
            </div>

            {!isCheckedIn ? (
              <div className="space-y-2">
                <label className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  Check-In Location
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {LOCATION_OPTIONS.map((opt) => {
                    const Icon = opt.icon;
                    const active = selectedLoc === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setSelectedLoc(opt.value)}
                        className={cn(
                          "flex items-center gap-1.5 rounded-[6px] border px-2 py-1.5 text-left text-xs transition-colors",
                          active ? "border-primary bg-accent text-accent-foreground font-medium" : "border-border bg-card text-secondary-foreground hover:bg-[var(--hover-bg)]"
                        )}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  disabled={busy}
                  onClick={() => runAction({ action: "check_in", workLocation: selectedLoc }, "Checked in for today.")}
                  className="w-full"
                >
                  <LogIn className="h-3.5 w-3.5" /> Check In Now
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">Location</span>
                  <WorkLocationBadge value={summary?.statusState.workLocation ?? "not_confirmed"} />
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      runAction(
                        { action: onBreak ? "end_break" : "start_break", breakType: "short_break" },
                        onBreak ? "Break ended." : "Break started."
                      )
                    }
                  >
                    {onBreak ? <Play className="h-3.5 w-3.5" /> : <Coffee className="h-3.5 w-3.5" />}
                    {onBreak ? "End Break" : "Start Break"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="danger"
                    disabled={busy}
                    onClick={() => runAction({ action: "check_out" }, "Checked out cleanly.")}
                  >
                    <Square className="h-3 w-3" /> Check Out
                  </Button>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Switch Work Location
                  </label>
                  <select
                    aria-label="Switch work location"
                    value={summary?.statusState.workLocation ?? "in_office"}
                    disabled={busy}
                    onChange={(e) =>
                      updateStatusPref({ workLocation: e.target.value }, "Work location updated.")
                    }
                    className="h-8 w-full rounded-[6px] border border-border bg-background px-2 text-xs text-foreground"
                  >
                    {LOCATION_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div>
              <label className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                Availability Status
              </label>
              <select
                aria-label="Availability status"
                value={summary?.statusState.availabilityOverride ?? "auto"}
                disabled={busy}
                onChange={(e) =>
                  updateStatusPref(
                    { availabilityOverride: e.target.value === "auto" ? null : e.target.value },
                    "Availability updated."
                  )
                }
                className="h-8 w-full rounded-[6px] border border-border bg-background px-2 text-xs text-foreground"
              >
                {AVAILABILITY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>

            <div className="border-t border-border pt-2 flex items-center justify-between text-xs">
              <Link
                href="/my-attendance"
                onClick={() => setOpen(false)}
                className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
              >
                <Clock className="h-3.5 w-3.5" /> Open My Attendance
              </Link>
              <CheckCircle2 className="h-3.5 w-3.5 text-[var(--success)]" aria-hidden="true" />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
