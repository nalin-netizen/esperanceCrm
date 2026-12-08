/**
 * EOS KPI Measurement Catalog
 *
 * Separation of concerns:
 *  - HOW a KPI is measured (source records, direction, pacing, attribution) is code,
 *    defined here, because it must be identical everywhere and auditable.
 *  - WHAT is expected (target values, effective dates, weights, active flag) is
 *    configuration, stored in `kpi_definitions` / `targets` and managed by
 *    authorized Admins/Managers. Defaults below are only used when the database
 *    row has no override; codes without an approved default are "Not Configured".
 *
 * Attribution rules (duplicate prevention):
 *  - Every count is a COUNT(DISTINCT id) over the single source table for that
 *    business event. Excel work-statistic imports write into `activities` with a
 *    unique `duplicate_fingerprint`, so imported and manual activities share one
 *    ledger and can never both earn credit for the same call.
 *  - Daily report `auto_counts` are a read-only mirror of the same ledger and are
 *    never added to KPI actuals.
 *  - Lead credit always goes to `original_generator_id`, even after a transfer.
 *  - Deal credit goes to the deal owner once, at `won_at`; revenue = won value only
 *    (pipeline value is never counted as revenue).
 *  - Archived / soft-deleted source records are excluded, so correcting or archiving
 *    a record reverses its credit on the next calculation.
 */
import type { AppRole } from "../types";
import type { MetricAggregation, MetricDirection, MetricPacing, MetricUnit, TargetPeriod } from "./performance-engine";

export type MetricSourceKey =
  | "calls"
  | "follow_ups_completed"
  | "overdue_follow_ups"
  | "leads_generated"
  | "qualified_leads"
  | "lead_qualification_rate"
  | "meetings_booked"
  | "meetings_completed"
  | "accepted_transfers"
  | "prospect_registrations"
  | "proposals_sent"
  | "deals_won"
  | "won_value"
  | "deal_conversion_rate"
  | "daily_report_compliance"
  | "tasks_on_time_rate"
  | "overdue_tasks"
  | "handovers_completed"
  | "transfer_approvals"
  | "approval_turnaround_hours"
  | "overdue_approvals"
  | "team_reporting_compliance"
  | "interviews_completed"
  | "documents_verified"
  | "positions_filled"
  | "leave_turnaround_hours"
  | "correction_turnaround_hours";

export type KpiCategory = "activity" | "quality" | "outcome" | "compliance" | "timeliness";

export interface KpiMetricDefinition {
  code: string;
  name: string;
  description: string;
  roles: readonly AppRole[];
  source: MetricSourceKey;
  unit: MetricUnit;
  direction: MetricDirection;
  aggregation: MetricAggregation;
  pacing: MetricPacing;
  category: KpiCategory;
  /** Default weight (%) in the role's overall score. 0 = tracked but not weighted. */
  defaultWeight: number;
  defaultTarget: number | null;
  defaultTargetPeriod: TargetPeriod;
  /** Seeded default awaiting management approval. */
  provisional: boolean;
  /** For rate metrics: minimum denominator before the result is evaluated. */
  minSample?: number;
  recommendation: string;
  action: { label: string; href: string } | null;
}

const ALL_EMPLOYEE_ROLES: readonly AppRole[] = ["ops_manager", "manager", "hr", "sdr", "bdm", "sales"];

function kpi(def: KpiMetricDefinition): KpiMetricDefinition {
  return def;
}

export const KPI_CATALOG: readonly KpiMetricDefinition[] = [
  // ---------------------------------------------------------------- SDR
  kpi({
    code: "sdr_monthly_leads_generated",
    name: "Leads Generated",
    description: "New, non-archived leads where you are the original generator.",
    roles: ["sdr"],
    source: "leads_generated",
    unit: "count",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "linear",
    category: "activity",
    defaultWeight: 20,
    defaultTarget: null,
    defaultTargetPeriod: "monthly",
    provisional: true,
    recommendation: "Review your assigned prospecting tasks and capture new qualified prospects through the lead workflow.",
    action: { label: "Add a lead", href: "/leads?create=1" }
  }),
  kpi({
    code: "sdr_monthly_hot_leads",
    name: "Qualified Leads",
    description: "Leads you generated that reached Hot temperature or Qualified/Converted workflow status.",
    roles: ["sdr"],
    source: "qualified_leads",
    unit: "count",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "linear",
    category: "quality",
    defaultWeight: 30,
    defaultTarget: 15,
    defaultTargetPeriod: "monthly",
    provisional: true,
    recommendation: "Review interested and contacted leads against the qualification criteria before generating more volume.",
    action: { label: "Review interested leads", href: "/leads?wstatus=interested" }
  }),
  kpi({
    code: "sdr_monthly_meetings",
    name: "Meetings Booked",
    description: "Meetings you organized in the period (cancelled meetings excluded).",
    roles: ["sdr"],
    source: "meetings_booked",
    unit: "count",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "linear",
    category: "outcome",
    defaultWeight: 20,
    defaultTarget: 20,
    defaultTargetPeriod: "monthly",
    provisional: false,
    recommendation: "Follow up with qualified prospects who have not yet agreed to a meeting.",
    action: { label: "Open meetings", href: "/meetings" }
  }),
  kpi({
    code: "sdr_monthly_follow_ups",
    name: "Follow-ups Completed",
    description: "Logged follow-up activities you performed.",
    roles: ["sdr"],
    source: "follow_ups_completed",
    unit: "count",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "linear",
    category: "activity",
    defaultWeight: 20,
    defaultTarget: null,
    defaultTargetPeriod: "monthly",
    provisional: true,
    recommendation: "Complete overdue follow-ups first, then today's scheduled follow-ups.",
    action: { label: "Review overdue follow-ups", href: "/activities?view=overdue" }
  }),
  kpi({
    code: "sdr_daily_calls",
    name: "Calls Completed",
    description: "Validated logged and imported calls (one credit per unique activity record).",
    roles: ["sdr"],
    source: "calls",
    unit: "count",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "linear",
    category: "activity",
    defaultWeight: 0,
    defaultTarget: 50,
    defaultTargetPeriod: "daily",
    provisional: false,
    recommendation: "Plan call blocks for today's remaining working hours.",
    action: { label: "Open today's activities", href: "/activities?view=today" }
  }),
  kpi({
    code: "sdr_monthly_accepted_transfers",
    name: "Accepted Client Transfers",
    description: "Transfers you initiated that the recipient accepted.",
    roles: ["sdr"],
    source: "accepted_transfers",
    unit: "count",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "linear",
    category: "outcome",
    defaultWeight: 0,
    defaultTarget: 12,
    defaultTargetPeriod: "monthly",
    provisional: true,
    recommendation: "Check pending transfers for missing requirement details that delay acceptance.",
    action: { label: "Open transfers", href: "/transfers" }
  }),
  kpi({
    code: "sdr_lead_qualification_rate",
    name: "Lead Qualification Rate",
    description: "Qualified leads ÷ leads generated in the period.",
    roles: ["sdr"],
    source: "lead_qualification_rate",
    unit: "percent",
    direction: "higher_is_better",
    aggregation: "point",
    pacing: "none",
    category: "quality",
    defaultWeight: 0,
    defaultTarget: null,
    defaultTargetPeriod: "monthly",
    provisional: true,
    minSample: 10,
    recommendation: "Review why recent leads were not qualified and refine targeting before adding volume.",
    action: { label: "Review contacted leads", href: "/leads?wstatus=contacted" }
  }),
  kpi({
    code: "sdr_prospect_registrations",
    name: "Prospect Registrations",
    description: "Client records registered where you are the original generator.",
    roles: ["sdr"],
    source: "prospect_registrations",
    unit: "count",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "linear",
    category: "outcome",
    defaultWeight: 0,
    defaultTarget: null,
    defaultTargetPeriod: "monthly",
    provisional: true,
    recommendation: "Register interested prospects so ownership and attribution are recorded.",
    action: { label: "Register a client", href: "/clients/register" }
  }),

  // ---------------------------------------------------------------- BDM
  kpi({
    code: "bdm_monthly_meetings",
    name: "Meetings Completed",
    description: "Meetings you organized that were marked Completed.",
    roles: ["bdm"],
    source: "meetings_completed",
    unit: "count",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "linear",
    category: "activity",
    defaultWeight: 20,
    defaultTarget: 20,
    defaultTargetPeriod: "monthly",
    provisional: true,
    recommendation: "Review scheduled and pending meetings and confirm attendance with qualified prospects.",
    action: { label: "Open meetings", href: "/meetings" }
  }),
  kpi({
    code: "bdm_monthly_proposals",
    name: "Proposals Sent",
    description: "Proposal versions you uploaded that were sent to the client.",
    roles: ["bdm"],
    source: "proposals_sent",
    unit: "count",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "linear",
    category: "activity",
    defaultWeight: 20,
    defaultTarget: 12,
    defaultTargetPeriod: "monthly",
    provisional: true,
    recommendation: "Review opportunities with completed meetings that do not yet have a proposal.",
    action: { label: "Open proposals", href: "/proposals" }
  }),
  kpi({
    code: "bdm_monthly_deals_won",
    name: "Deals Won",
    description: "Deals you own that moved to Won in the period (counted once, at won date).",
    roles: ["bdm"],
    source: "deals_won",
    unit: "count",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "linear",
    category: "outcome",
    defaultWeight: 25,
    defaultTarget: 4,
    defaultTargetPeriod: "monthly",
    provisional: true,
    recommendation: "Review deals in negotiation and decision-pending stages for the next commercial action.",
    action: { label: "Open pipeline", href: "/deals" }
  }),
  kpi({
    code: "bdm_monthly_won_value",
    name: "Revenue Won",
    description: "Confirmed won deal value (pipeline value is excluded).",
    roles: ["bdm"],
    source: "won_value",
    unit: "paise",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "linear",
    category: "outcome",
    defaultWeight: 25,
    defaultTarget: 150000000,
    defaultTargetPeriod: "monthly",
    provisional: true,
    recommendation: "Prioritise high-value opportunities closest to decision.",
    action: { label: "Open pipeline", href: "/deals" }
  }),
  kpi({
    code: "bdm_conversion_rate",
    name: "Deal Conversion Rate",
    description: "Won ÷ (won + lost) deals closed in the period.",
    roles: ["bdm", "sales"],
    source: "deal_conversion_rate",
    unit: "percent",
    direction: "higher_is_better",
    aggregation: "point",
    pacing: "none",
    category: "quality",
    defaultWeight: 0,
    defaultTarget: null,
    defaultTargetPeriod: "monthly",
    provisional: true,
    minSample: 3,
    recommendation: "Review lost-deal reasons and proposal/negotiation stages for recurring objections.",
    action: { label: "Open pipeline", href: "/deals" }
  }),

  // ---------------------------------------------------------------- Sales
  kpi({
    code: "sales_daily_calls",
    name: "Calls Completed",
    description: "Validated logged and imported calls (one credit per unique activity record).",
    roles: ["sales"],
    source: "calls",
    unit: "count",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "linear",
    category: "activity",
    defaultWeight: 25,
    defaultTarget: 30,
    defaultTargetPeriod: "daily",
    provisional: true,
    recommendation: "Plan call blocks for assigned leads awaiting first contact.",
    action: { label: "Open today's activities", href: "/activities?view=today" }
  }),
  kpi({
    code: "sales_monthly_meetings_completed",
    name: "Meetings Completed",
    description: "Meetings you organized that were marked Completed.",
    roles: ["sales"],
    source: "meetings_completed",
    unit: "count",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "linear",
    category: "activity",
    defaultWeight: 20,
    defaultTarget: null,
    defaultTargetPeriod: "monthly",
    provisional: true,
    recommendation: "Review upcoming meetings and follow up with prospects who have not confirmed.",
    action: { label: "Open meetings", href: "/meetings" }
  }),
  kpi({
    code: "sales_monthly_deals_won",
    name: "Deals Closed",
    description: "Deals you own that moved to Won in the period.",
    roles: ["sales"],
    source: "deals_won",
    unit: "count",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "linear",
    category: "outcome",
    defaultWeight: 35,
    defaultTarget: 5,
    defaultTargetPeriod: "monthly",
    provisional: true,
    recommendation: "Review opportunities awaiting action in proposal and negotiation stages.",
    action: { label: "Open pipeline", href: "/deals" }
  }),
  kpi({
    code: "sales_monthly_follow_ups",
    name: "Client Follow-ups",
    description: "Logged follow-up activities you performed.",
    roles: ["sales"],
    source: "follow_ups_completed",
    unit: "count",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "linear",
    category: "activity",
    defaultWeight: 10,
    defaultTarget: null,
    defaultTargetPeriod: "monthly",
    provisional: true,
    recommendation: "Complete overdue client follow-ups.",
    action: { label: "Review overdue follow-ups", href: "/activities?view=overdue" }
  }),

  // ---------------------------------------------------------------- Operations
  kpi({
    code: "ops_handovers_completed",
    name: "Client Handovers Accepted",
    description: "Client delivery handovers you acknowledged in the period.",
    roles: ["ops_manager"],
    source: "handovers_completed",
    unit: "count",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "none",
    category: "outcome",
    defaultWeight: 25,
    defaultTarget: null,
    defaultTargetPeriod: "monthly",
    provisional: true,
    recommendation: "Review clients awaiting delivery handover acknowledgement.",
    action: { label: "Open handover queue", href: "/onboarding" }
  }),
  kpi({
    code: "ops_transfer_approvals",
    name: "Transfer Approvals Processed",
    description: "Client transfers you approved in the period.",
    roles: ["ops_manager"],
    source: "transfer_approvals",
    unit: "count",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "none",
    category: "activity",
    defaultWeight: 10,
    defaultTarget: null,
    defaultTargetPeriod: "monthly",
    provisional: true,
    recommendation: "Review transfers waiting for approval.",
    action: { label: "Open transfers", href: "/transfers" }
  }),

  // ---------------------------------------------------------------- Manager
  kpi({
    code: "mgr_team_reporting_compliance",
    name: "Team Reporting Compliance",
    description: "Share of your direct reports' expected daily reports that were submitted.",
    roles: ["manager"],
    source: "team_reporting_compliance",
    unit: "percent",
    direction: "higher_is_better",
    aggregation: "point",
    pacing: "none",
    category: "compliance",
    defaultWeight: 30,
    defaultTarget: 100,
    defaultTargetPeriod: "monthly",
    provisional: true,
    minSample: 5,
    recommendation: "Review which team members have missing daily reports and agree a submission routine.",
    action: { label: "Open daily updates", href: "/daily-updates" }
  }),
  kpi({
    code: "mgr_approval_turnaround_hours",
    name: "Transfer Approval Turnaround",
    description: "Average hours from transfer request to your approval (lower is better).",
    roles: ["manager"],
    source: "approval_turnaround_hours",
    unit: "hours",
    direction: "lower_is_better",
    aggregation: "point",
    pacing: "none",
    category: "timeliness",
    defaultWeight: 25,
    defaultTarget: null,
    defaultTargetPeriod: "monthly",
    provisional: true,
    minSample: 3,
    recommendation: "Review pending transfer approvals daily so handovers are not delayed.",
    action: { label: "Open transfers", href: "/transfers" }
  }),
  kpi({
    code: "mgr_overdue_approvals",
    name: "Overdue Approvals",
    description: "Team transfers waiting for approval for more than 24 hours (lower is better).",
    roles: ["manager", "ops_manager"],
    source: "overdue_approvals",
    unit: "count",
    direction: "lower_is_better",
    aggregation: "point",
    pacing: "none",
    category: "timeliness",
    defaultWeight: 20,
    defaultTarget: null,
    defaultTargetPeriod: "monthly",
    provisional: true,
    recommendation: "Resolve approvals pending for more than 24 hours.",
    action: { label: "Open transfers", href: "/transfers" }
  }),

  // ---------------------------------------------------------------- HR
  kpi({
    code: "hr_interviews_completed",
    name: "Interviews Completed",
    description: "Interviews you scheduled or conducted that were marked Completed.",
    roles: ["hr"],
    source: "interviews_completed",
    unit: "count",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "linear",
    category: "activity",
    defaultWeight: 25,
    defaultTarget: null,
    defaultTargetPeriod: "monthly",
    provisional: true,
    recommendation: "Review candidates waiting in Screening and Interview stages.",
    action: { label: "Open recruitment", href: "/hr" }
  }),
  kpi({
    code: "hr_documents_verified",
    name: "Documents Verified",
    description: "Employee documents you verified in the period.",
    roles: ["hr"],
    source: "documents_verified",
    unit: "count",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "none",
    category: "activity",
    defaultWeight: 25,
    defaultTarget: null,
    defaultTargetPeriod: "monthly",
    provisional: true,
    recommendation: "Review documents awaiting verification.",
    action: { label: "Open employees", href: "/employees" }
  }),
  kpi({
    code: "hr_positions_filled",
    name: "Positions Filled",
    description: "Candidates you created who reached Joined in the period.",
    roles: ["hr"],
    source: "positions_filled",
    unit: "count",
    direction: "higher_is_better",
    aggregation: "sum",
    pacing: "none",
    category: "outcome",
    defaultWeight: 10,
    defaultTarget: null,
    defaultTargetPeriod: "monthly",
    provisional: true,
    recommendation: "Review open positions and candidates at Offer stage.",
    action: { label: "Open recruitment", href: "/hr" }
  }),
  kpi({
    code: "hr_leave_turnaround_hours",
    name: "Leave Processing Turnaround",
    description: "Average hours from leave request to your review (lower is better).",
    roles: ["hr"],
    source: "leave_turnaround_hours",
    unit: "hours",
    direction: "lower_is_better",
    aggregation: "point",
    pacing: "none",
    category: "timeliness",
    defaultWeight: 20,
    defaultTarget: null,
    defaultTargetPeriod: "monthly",
    provisional: true,
    minSample: 3,
    recommendation: "Review pending leave requests.",
    action: { label: "Open attendance operations", href: "/admin/attendance" }
  }),
  kpi({
    code: "hr_correction_turnaround_hours",
    name: "Attendance Correction Turnaround",
    description: "Average hours from correction request to your review (lower is better).",
    roles: ["hr"],
    source: "correction_turnaround_hours",
    unit: "hours",
    direction: "lower_is_better",
    aggregation: "point",
    pacing: "none",
    category: "timeliness",
    defaultWeight: 10,
    defaultTarget: null,
    defaultTargetPeriod: "monthly",
    provisional: true,
    minSample: 3,
    recommendation: "Review pending attendance corrections.",
    action: { label: "Open attendance operations", href: "/admin/attendance" }
  }),

  // ---------------------------------------------------------------- Shared
  kpi({
    code: "tasks_on_time_rate",
    name: "On-time Task Completion",
    description: "Board tasks with a due date completed on or before the due date, as a share of tasks due in the period.",
    roles: ["ops_manager", "manager"],
    source: "tasks_on_time_rate",
    unit: "percent",
    direction: "higher_is_better",
    aggregation: "point",
    pacing: "none",
    category: "timeliness",
    defaultWeight: 15,
    defaultTarget: null,
    defaultTargetPeriod: "monthly",
    provisional: true,
    minSample: 5,
    recommendation: "Review overdue and blocked tasks and resolve dependencies.",
    action: { label: "Review overdue tasks", href: "/board?due=overdue" }
  }),
  kpi({
    code: "overdue_tasks",
    name: "Overdue Tasks",
    description: "Open Board tasks past their due date today (lower is better).",
    roles: ["ops_manager"],
    source: "overdue_tasks",
    unit: "count",
    direction: "lower_is_better",
    aggregation: "point",
    pacing: "none",
    category: "timeliness",
    defaultWeight: 20,
    defaultTarget: null,
    defaultTargetPeriod: "monthly",
    provisional: true,
    recommendation: "Review overdue tasks and re-plan or complete them.",
    action: { label: "Review overdue tasks", href: "/board?due=overdue" }
  }),
  kpi({
    code: "daily_report_compliance",
    name: "Daily Report Compliance",
    description: "Share of your completed eligible working days with a submitted daily report.",
    roles: ALL_EMPLOYEE_ROLES,
    source: "daily_report_compliance",
    unit: "percent",
    direction: "higher_is_better",
    aggregation: "point",
    pacing: "none",
    category: "compliance",
    defaultWeight: 10,
    defaultTarget: 100,
    defaultTargetPeriod: "monthly",
    provisional: false,
    minSample: 1,
    recommendation: "Complete any pending daily reports.",
    action: { label: "Open daily updates", href: "/daily-updates" }
  })
];

const BY_CODE = new Map(KPI_CATALOG.map((d) => [d.code, d]));

export function getKpiMetric(code: string): KpiMetricDefinition | undefined {
  return BY_CODE.get(code);
}

export function kpiMetricsForRole(role: AppRole): KpiMetricDefinition[] {
  return KPI_CATALOG.filter((d) => d.roles.includes(role));
}

/** Validates that the active weighted KPIs for each role sum to 100%. */
export function roleWeightTotals(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const role of ALL_EMPLOYEE_ROLES) {
    out[role] = kpiMetricsForRole(role).reduce((s, d) => s + d.defaultWeight, 0);
  }
  return out;
}
