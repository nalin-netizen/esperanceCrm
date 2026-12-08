import { requirePermission } from "@ba/authorization";
import { AppError, formatInrFromPaise, generateSafeCsv } from "@ba/utils";
import { exportReportTypeSchema } from "@ba/validation";
import {
  aggregateCallsByPerformer,
  aggregateDealsByStage,
  aggregateLeadsBySource,
  aggregateWonDealsByOwner
} from "./aggregates";
import { getTeamMemberIds, type ServiceContext } from "./base";
import { KPIService, DailyUpdateService } from "./kpi.service";
import { AttendanceService, formatMinutesAsHoursLabel } from "./attendance.service";
import { PresenceService } from "./presence.service";

export class ReportService {
  static async getLeadSourceReport(ctx: ServiceContext) {
    const scope = requirePermission(ctx.actor, "lead:read");
    // Grouped in Postgres: row-fetch + JS grouping was truncated at 1,000 leads.
    return aggregateLeadsBySource(ctx, {
      teamId: scope === "team" && ctx.actor.teamId ? ctx.actor.teamId : null,
      handlerId: scope === "own" || (scope === "team" && !ctx.actor.teamId) ? ctx.actor.userId : null
    });
  }

  static async getPipelineSummary(ctx: ServiceContext) {
    const scope = requirePermission(ctx.actor, "deal:read");
    if (scope === "limited") {
      throw new AppError("FORBIDDEN", "SDR role cannot access commercial pipeline figures.", 403);
    }
    const stages = await aggregateDealsByStage(ctx, {
      teamId: scope === "team" && ctx.actor.teamId ? ctx.actor.teamId : null,
      ownerId: scope === "own" || (scope === "team" && !ctx.actor.teamId) ? ctx.actor.userId : null
    });

    const openStages = new Set(["meeting_completed", "proposal_sent", "negotiation"]);
    const openPipelinePaise = stages
      .filter((s) => openStages.has(s.stage))
      .reduce((sum, s) => sum + s.totalValuePaise, 0);
    const wonValuePaise = stages.find((s) => s.stage === "won")?.totalValuePaise ?? 0;

    return { stages, openPipelinePaise, wonValuePaise };
  }

  static async getTeamLeaderboard(ctx: ServiceContext) {
    const scope = requirePermission(ctx.actor, "kpi:read");
    const hideCommercial = ctx.actor.role === "sdr" || ctx.actor.role === "hr";

    let profilesQ = ctx.db
      .from("profiles")
      .select("id, full_name, employee_code, role, team_id")
      .in("employment_status", ["active", "on_notice"])
      .in("role", ["sdr", "bdm", "sales"]);
    if (scope === "team" && ctx.actor.teamId) profilesQ = profilesQ.eq("team_id", ctx.actor.teamId);
    else if (scope === "own" || scope === "team") profilesQ = profilesQ.eq("id", ctx.actor.userId);

    const profilesRes = await profilesQ;
    if (profilesRes.error) throw new AppError("REPORT_QUERY_FAILED", "Unable to load the team leaderboard.", 500);
    const profiles = profilesRes.data ?? [];
    const ids = profiles.map((p) => p.id as string);

    // Per-employee totals are aggregated in Postgres (previously every call
    // activity and won deal was downloaded, and silently capped at 1,000 rows).
    const [callStats, wonStats] = await Promise.all([
      aggregateCallsByPerformer(ctx, ids),
      hideCommercial
        ? Promise.resolve(new Map<string, { count: number; valuePaise: number }>())
        : aggregateWonDealsByOwner(ctx, ids)
    ]);

    return profiles
      .map((p) => {
        const c = callStats.get(p.id);
        const w = wonStats.get(p.id);
        return {
          employeeId: p.id,
          employeeCode: p.employee_code,
          fullName: p.full_name,
          role: p.role,
          calls: c?.calls ?? 0,
          connected: c?.connected ?? 0,
          dealsWon: w?.count ?? 0,
          wonValuePaise: w?.valuePaise ?? 0
        };
      })
      .sort((a, b) => b.wonValuePaise - a.wonValuePaise || b.calls - a.calls);
  }

  /**
   * Permission-scoped CSV export with formula injection protection.
   */
  static async exportReportCsv(
    ctx: ServiceContext,
    rawReportType: string
  ): Promise<{ filename: string; csv: string }> {
    requirePermission(ctx.actor, "report:export");
    const parsedType = exportReportTypeSchema.safeParse(rawReportType);
    if (!parsedType.success) {
      throw new AppError("INVALID_REPORT_TYPE", `Unsupported report type "${rawReportType}".`, 400);
    }
    const reportType = parsedType.data;
    const today = new Date().toISOString().slice(0, 10);

    switch (reportType) {
      case "leads": {
        const scope = requirePermission(ctx.actor, "lead:read");
        let query = ctx.db
          .from("leads")
          .select("lead_code, company_name, contact_name, phone, email, lead_source, status, interested, created_at")
          .order("created_at", { ascending: false })
          .limit(5000);
        if (scope === "team" && ctx.actor.teamId) query = query.eq("team_id", ctx.actor.teamId);
        else if (scope === "own" || scope === "team") query = query.eq("current_handler_id", ctx.actor.userId);
        const res = await query;
        const rows = res.data ?? [];
        return {
          filename: `eos-leads-${today}.csv`,
          csv: generateSafeCsv(
            ["Lead Code", "Company", "Contact", "Phone", "Email", "Source", "Status", "Interested", "Created At"],
            rows.map((r) => [
              r.lead_code,
              r.company_name,
              r.contact_name,
              r.phone,
              r.email,
              r.lead_source,
              r.status,
              r.interested ? "Yes" : "No",
              r.created_at
            ])
          )
        };
      }
      case "sales_stats": {
        requirePermission(ctx.actor, "kpi:read");
        if (ctx.actor.role === "hr") {
          throw new AppError("FORBIDDEN", "HR role cannot export commercial sales work statistics.", 403);
        }
        const stats = await KPIService.getSalesWorkStats(ctx);
        const rows: Array<[string, string | number]> = [
          ["Total Leads Uploaded", stats.totalLeadsUploaded],
          ["Valid Leads", stats.validLeads],
          ["Duplicate Leads", stats.duplicateLeads],
          ["Failed Records", stats.failedRecords],
          ["Hot Leads", stats.hotLeads],
          ["Calls Completed", stats.callsCompleted],
          ["Connected Calls", stats.connectedCalls],
          ["Meetings Scheduled", stats.meetingsScheduled],
          ["Meetings Attended", stats.meetingsAttended]
        ];
        if (ctx.actor.role !== "sdr") {
          rows.push(
            ["Proposals Sent", stats.proposalsSent],
            ["Deals Won", stats.dealsWon],
            ["Won Deal Value (INR)", formatInrFromPaise(stats.wonDealValuePaise)]
          );
        }
        rows.push(["Call Connection Rate (%)", stats.callConnectionRate]);
        return {
          filename: `eos-sales-work-stats-${today}.csv`,
          csv: generateSafeCsv(["Metric", "Value"], rows)
        };
      }
      case "pipeline": {
        const summary = await ReportService.getPipelineSummary(ctx);
        return {
          filename: `eos-pipeline-${today}.csv`,
          csv: generateSafeCsv(
            ["Stage", "Deal Count", "Total Value (INR)"],
            summary.stages.map((s) => [s.stage, s.count, formatInrFromPaise(s.totalValuePaise)])
          )
        };
      }
      case "transfers": {
        const scope = requirePermission(ctx.actor, "lead:read");
        let query = ctx.db
          .from("client_transfers")
          .select("id, lead_id, status, reason, requested_at, approved_at, accepted_at")
          .order("requested_at", { ascending: false })
          .limit(2000);
        if (scope === "team" && ctx.actor.teamId) {
          const memberIds = await getTeamMemberIds(ctx);
          const inList = `(${memberIds.join(",")})`;
          query = query.or(
            `to_team_id.eq.${ctx.actor.teamId},from_handler_id.in.${inList},to_handler_id.in.${inList},initiated_by.in.${inList}`
          );
        } else if (scope === "own" || scope === "team") {
          query = query.or(
            `from_handler_id.eq.${ctx.actor.userId},to_handler_id.eq.${ctx.actor.userId},initiated_by.eq.${ctx.actor.userId}`
          );
        }
        const res = await query;
        return {
          filename: `eos-transfers-${today}.csv`,
          csv: generateSafeCsv(
            ["Transfer ID", "Lead ID", "Status", "Reason", "Requested At", "Approved At", "Accepted At"],
            (res.data ?? []).map((t) => [t.id, t.lead_id, t.status, t.reason, t.requested_at, t.approved_at, t.accepted_at])
          )
        };
      }
      case "daily_updates": {
        const rows = await DailyUpdateService.listVisibleUpdates(ctx, 2000);
        return {
          filename: `eos-daily-updates-${today}.csv`,
          csv: generateSafeCsv(
            ["Work Date", "Role", "Status", "Summary", "Submitted At"],
            rows.map((u) => [u.work_date, u.role, u.status, u.summary, u.submitted_at])
          )
        };
      }
      case "hr_headcount": {
        requirePermission(ctx.actor, "employee:manage_hr");
        const res = await ctx.db
          .from("profiles")
          .select("employee_code, full_name, role, employment_status, joining_date")
          .order("employee_code", { ascending: true });
        return {
          filename: `eos-hr-headcount-${today}.csv`,
          csv: generateSafeCsv(
            ["Employee Code", "Full Name", "Role", "Status", "Joining Date"],
            (res.data ?? []).map((p) => [p.employee_code, p.full_name, p.role, p.employment_status, p.joining_date])
          )
        };
      }
      case "attendance_daily": {
        const res = await AttendanceService.listTeamAttendance(ctx, { date: today });
        return {
          filename: `eos-attendance-daily-${res.date}.csv`,
          csv: generateSafeCsv(
            ["Employee Code", "Full Name", "Role", "Date", "Status", "Work Location", "First Check-In", "Last Check-Out", "Net Hours", "Break Minutes", "Late Minutes"],
            res.items.map((r) => [
              r.employeeCode,
              r.fullName,
              r.role,
              r.attendanceDate,
              r.status,
              r.workLocation,
              r.firstCheckInAt ?? "—",
              r.lastCheckOutAt ?? "—",
              formatMinutesAsHoursLabel(r.netWorkMinutes),
              r.breakMinutes,
              r.lateMinutes
            ])
          )
        };
      }
      case "attendance_monthly": {
        const reg = await AttendanceService.getMonthlyRegister(ctx, { yearMonth: today.slice(0, 7) });
        return {
          filename: `eos-attendance-monthly-${reg.yearMonth}.csv`,
          csv: generateSafeCsv(
            ["Employee Code", "Full Name", "Role", "Present Days", "Late Days", "Half Days", "Absent Days", "Leave Days", "Total Hours"],
            reg.rows.map((r) => [
              r.employeeCode,
              r.fullName,
              r.role,
              r.totals.presentDays,
              r.totals.lateDays,
              r.totals.halfDays,
              r.totals.absentDays,
              r.totals.leaveDays,
              formatMinutesAsHoursLabel(r.totals.totalNetMinutes)
            ])
          )
        };
      }
      case "work_location": {
        const dir = await PresenceService.getAvailabilityDirectory(ctx);
        return {
          filename: `eos-work-locations-${dir.date}.csv`,
          csv: generateSafeCsv(
            ["Employee Code", "Full Name", "Role", "Presence", "Work Location", "Availability", "Checked In"],
            dir.items.map((i) => [
              i.employeeCode,
              i.fullName,
              i.role,
              i.presenceStatus,
              i.workLocation,
              i.availabilityStatus,
              i.isCheckedIn ? "Yes" : "No"
            ])
          )
        };
      }
      case "employee_sessions": {
        const sess = await AttendanceService.listSessions(ctx, { pageSize: 100 });
        return {
          filename: `eos-employee-sessions-${today}.csv`,
          csv: generateSafeCsv(
            ["Employee", "Login At", "Last Confirmed Activity", "Logout At", "Logout Type", "Active"],
            sess.items.map((s) => {
              const emp = s.employee as { full_name?: string; employee_code?: string } | null;
              return [
                emp ? `${emp.full_name ?? ""} (${emp.employee_code ?? ""})` : String(s.user_id),
                s.login_at,
                s.last_confirmed_activity_at,
                s.logout_at ?? "Still Active / Unconfirmed",
                s.logout_type ?? "—",
                s.is_active ? "Yes" : "No"
              ];
            })
          )
        };
      }
    }
  }
}
