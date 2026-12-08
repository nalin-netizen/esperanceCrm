"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { ROLE_SHORT_LABELS, routes, type AppRole } from "@esperance/ba/shared-core";
import {
  AttendanceStatusBadge,
  AvailabilityBadge,
  EmployeeAvatar,
  formatIstTimeLabel,
  formatMinutesLabel,
  PresenceBadge,
  WorkLocationBadge
} from "@/components/shared/attendance-presence";
import { KPICard, PageHeader } from "@/components/shared/kpi-card";
import { Button, Card, CardContent, EmptyState, Input, SelectNative } from "@/components/ui/primitives";

export interface AvailabilityDirectoryItem {
  userId: string;
  employeeCode: string;
  fullName: string;
  email: string;
  role: string;
  department: string | null;
  designation: string | null;
  presenceStatus: string;
  workLocation: string;
  availabilityStatus: string;
  isCheckedIn: boolean;
  onBreak: boolean;
  manualStatusNote: string | null;
  lastSeenAt: string | null;
  firstCheckInAt: string | null;
  lastCheckOutAt: string | null;
  netWorkMinutes: number;
  attendanceStatus: string;
}

export function AvailabilityDirectoryView({
  initialData,
  title = "Live Employee Availability",
  description = "Real-time presence, work location, break status, and check-in visibility across authorized employees."
}: {
  initialData: {
    date: string;
    items: AvailabilityDirectoryItem[];
    summary: {
      online: number;
      away: number;
      offline: number;
      available: number;
      onBreak: number;
      inMeeting: number;
      wfh: number;
      inOffice: number;
      onLeave: number;
    };
  };
  title?: string;
  description?: string;
}) {
  const router = useRouter();
  const [search, setSearch] = React.useState("");
  const [presence, setPresence] = React.useState("all");
  const [location, setLocation] = React.useState("all");
  const [availability, setAvailability] = React.useState("all");

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return initialData.items.filter((i) => {
      if (presence !== "all" && i.presenceStatus !== presence) return false;
      if (location !== "all" && i.workLocation !== location) return false;
      if (availability !== "all" && i.availabilityStatus !== availability) return false;
      if (
        q &&
        !i.fullName.toLowerCase().includes(q) &&
        !i.employeeCode.toLowerCase().includes(q) &&
        !(i.department ?? "").toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [initialData.items, search, presence, location, availability]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={title}
        description={description}
        actions={
          <Button type="button" size="sm" variant="outline" onClick={() => router.refresh()}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh Status
          </Button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <KPICard label="Online Now" value={initialData.summary.online} rag="green" sublabel={`${initialData.summary.away} away`} />
        <KPICard label="Available" value={initialData.summary.available} rag="green" />
        <KPICard label="On Break" value={initialData.summary.onBreak} rag={initialData.summary.onBreak > 0 ? "yellow" : undefined} />
        <KPICard label="In Meeting" value={initialData.summary.inMeeting} />
        <KPICard label="In Office / WFH" value={`${initialData.summary.inOffice} / ${initialData.summary.wfh}`} />
        <KPICard label="On Leave" value={initialData.summary.onLeave} />
      </div>

      <Card>
        <CardContent className="p-4">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search employee, code, department..."
              className="h-8 w-56 text-xs"
            />
            <SelectNative aria-label="Filter presence" value={presence} onChange={(e) => setPresence(e.target.value)} className="h-8 w-36 text-xs">
              <option value="all">All Presence</option>
              <option value="online">Online</option>
              <option value="away">Away</option>
              <option value="offline">Offline</option>
            </SelectNative>
            <SelectNative aria-label="Filter location" value={location} onChange={(e) => setLocation(e.target.value)} className="h-8 w-40 text-xs">
              <option value="all">All Locations</option>
              <option value="in_office">In Office</option>
              <option value="work_from_home">Work From Home</option>
              <option value="client_location">Client Location</option>
              <option value="out_of_office">Out of Office</option>
              <option value="on_leave">On Leave</option>
              <option value="not_confirmed">Not Confirmed</option>
            </SelectNative>
            <SelectNative aria-label="Filter availability" value={availability} onChange={(e) => setAvailability(e.target.value)} className="h-8 w-40 text-xs">
              <option value="all">All Availability</option>
              <option value="available">Available</option>
              <option value="busy">Busy</option>
              <option value="in_meeting">In Meeting</option>
              <option value="on_break">On Break</option>
              <option value="do_not_disturb">Do Not Disturb</option>
              <option value="checked_out">Checked Out</option>
              <option value="unavailable">Unavailable</option>
            </SelectNative>
          </div>

          {filtered.length === 0 ? (
            <EmptyState title="No employees match your filters" description="Reset the presence or location filters to view your team." />
          ) : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {filtered.map((emp) => (
                <div key={emp.userId} className="rounded-[10px] border border-border bg-background p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <EmployeeAvatar name={emp.fullName} presence={emp.presenceStatus} size="md" />
                      <div className="min-w-0">
                        <Link
                          href={routes.employee({ id: emp.userId, code: emp.employeeCode })}
                          className="block truncate text-sm font-semibold text-foreground hover:text-primary hover:underline"
                        >
                          {emp.fullName}
                        </Link>
                        <p className="truncate text-xs text-muted-foreground">
                          <span className="font-mono">{emp.employeeCode}</span> · {ROLE_SHORT_LABELS[emp.role as AppRole] ?? emp.role}
                        </p>
                      </div>
                    </div>
                    <PresenceBadge value={emp.presenceStatus} />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <WorkLocationBadge value={emp.workLocation} />
                    <AvailabilityBadge value={emp.availabilityStatus} />
                    <AttendanceStatusBadge value={emp.attendanceStatus} />
                  </div>

                  <div className="flex items-center justify-between border-t border-border pt-2 text-[11px] text-muted-foreground">
                    <span>In: {formatIstTimeLabel(emp.firstCheckInAt)}</span>
                    <span className="tabular-nums font-medium text-foreground">Net: {formatMinutesLabel(emp.netWorkMinutes)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
