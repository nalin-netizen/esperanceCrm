export type SemanticTone =
  | "brand"
  | "neutral"
  | "success"
  | "info"
  | "warning"
  | "danger"
  | "purple"
  | "orange"
  | "cyan"
  | "emerald"
  | "pink"
  | "indigo"
  | "teal"
  | "violet"
  | "rose";

export type TagColorKey =
  | "brand"
  | "green"
  | "emerald"
  | "blue"
  | "cyan"
  | "purple"
  | "violet"
  | "indigo"
  | "orange"
  | "amber"
  | "red"
  | "rose"
  | "pink"
  | "teal"
  | "slate"
  | "gray";

export type TagCategoryKey = "general" | "service" | "source" | "custom";

export type StatusDomain =
  | "lead"
  | "lead_temperature"
  | "lead_workflow"
  | "priority"
  | "client"
  | "deal"
  | "transfer"
  | "activity"
  | "meeting"
  | "proposal"
  | "onboarding"
  | "employee"
  | "account_status"
  | "candidate"
  | "job_opening"
  | "hr_document"
  | "daily_update"
  | "import"
  | "notification"
  | "kpi"
  | "system"
  | "attendance"
  | "presence"
  | "work_location"
  | "availability"
  | "leave"
  | "work_arrangement"
  | "correction";

export interface StatusDefinition {
  /** Domain-qualified canonical key, e.g. `deal.won` */
  key: string;
  /** Raw persisted identifier, e.g. `won` */
  id: string;
  label: string;
  domain: StatusDomain;
  tone: SemanticTone;
  order: number;
  description: string;
  isActive: boolean;
}

export const TAG_PALETTE: ReadonlyArray<{ key: Exclude<TagColorKey, "gray">; label: string; tone: SemanticTone }> = [
  { key: "blue", label: "Blue", tone: "info" },
  { key: "green", label: "Green", tone: "success" },
  { key: "emerald", label: "Emerald", tone: "emerald" },
  { key: "cyan", label: "Cyan", tone: "cyan" },
  { key: "teal", label: "Teal", tone: "teal" },
  { key: "purple", label: "Purple", tone: "purple" },
  { key: "violet", label: "Violet", tone: "violet" },
  { key: "indigo", label: "Indigo", tone: "indigo" },
  { key: "orange", label: "Orange", tone: "orange" },
  { key: "amber", label: "Amber", tone: "warning" },
  { key: "red", label: "Red", tone: "danger" },
  { key: "rose", label: "Rose", tone: "rose" },
  { key: "pink", label: "Pink", tone: "pink" },
  { key: "brand", label: "Brand Green", tone: "brand" },
  { key: "slate", label: "Neutral Gray", tone: "neutral" }
];

export function tagColorToSemanticTone(color: string | null | undefined): SemanticTone {
  const c = (color ?? "").toLowerCase();
  if (c === "green") return "success";
  if (c === "blue") return "info";
  if (c === "amber") return "warning";
  if (c === "red") return "danger";
  if (c === "slate" || c === "gray" || c === "neutral") return "neutral";
  if (
    c === "brand" ||
    c === "purple" ||
    c === "orange" ||
    c === "cyan" ||
    c === "emerald" ||
    c === "pink" ||
    c === "indigo" ||
    c === "teal" ||
    c === "violet" ||
    c === "rose"
  ) {
    return c;
  }
  return "neutral";
}

export const LEAD_TEMPERATURE_META: Record<
  "hot" | "warm" | "cold" | "unclassified",
  { id: "hot" | "warm" | "cold" | "unclassified"; label: string; shortLabel: string; tone: SemanticTone; description: string }
> = {
  hot: {
    id: "hot",
    label: "Hot Lead",
    shortLabel: "Hot",
    tone: "danger",
    description: "High conversion potential requiring immediate sales attention."
  },
  warm: {
    id: "warm",
    label: "Warm Lead",
    shortLabel: "Warm",
    tone: "orange",
    description: "Active interest; schedule regular discovery follow-ups."
  },
  cold: {
    id: "cold",
    label: "Cold Lead",
    shortLabel: "Cold",
    tone: "info",
    description: "Early outreach or lower immediate readiness; nurture periodically."
  },
  unclassified: {
    id: "unclassified",
    label: "Unclassified",
    shortLabel: "Unclassified",
    tone: "neutral",
    description: "Lead temperature not yet classified."
  }
};

export const PRIORITY_META: Record<
  "critical" | "urgent" | "high" | "medium" | "low" | "none",
  { id: string; label: string; tone: SemanticTone; order: number }
> = {
  critical: { id: "critical", label: "Critical", tone: "danger", order: 1 },
  urgent: { id: "urgent", label: "Critical", tone: "danger", order: 1 },
  high: { id: "high", label: "High", tone: "orange", order: 2 },
  medium: { id: "medium", label: "Medium", tone: "warning", order: 3 },
  low: { id: "low", label: "Low", tone: "info", order: 4 },
  none: { id: "none", label: "None", tone: "neutral", order: 5 }
};

export const LEAD_SOURCE_META: Record<string, { label: string; tone: SemanticTone }> = {
  linkedin: { label: "LinkedIn", tone: "info" },
  instagram: { label: "Instagram", tone: "pink" },
  inbound_web: { label: "Website Enquiry", tone: "cyan" },
  website_enquiry: { label: "Website Enquiry", tone: "cyan" },
  referral: { label: "Referral", tone: "emerald" },
  outbound_call: { label: "Cold Calling", tone: "orange" },
  cold_calling: { label: "Cold Calling", tone: "orange" },
  email_outreach: { label: "Email Outreach", tone: "purple" },
  existing_client: { label: "Existing Client", tone: "success" },
  paid_campaign: { label: "Paid Campaign", tone: "warning" },
  networking: { label: "Networking", tone: "indigo" },
  excel_import: { label: "Spreadsheet Import", tone: "teal" },
  sdr_initial_onboarding: { label: "SDR Prospect", tone: "purple" },
  manual: { label: "Manual Entry", tone: "neutral" },
  unknown: { label: "Other", tone: "neutral" }
};

export function resolveSourceMeta(source: string | null | undefined): { label: string; tone: SemanticTone } {
  if (!source) return { label: "Other", tone: "neutral" };
  const normalized = source.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return (
    LEAD_SOURCE_META[normalized] ?? {
      label: source.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
      tone: "neutral"
    }
  );
}

const SERVICE_COLOR_RULES: Array<{ match: RegExp; tone: SemanticTone }> = [
  { match: /website|web\s+platform|web\s+dev/i, tone: "info" },
  { match: /\bseo\b|search\s+engine/i, tone: "success" },
  { match: /social\s+media|smm/i, tone: "purple" },
  { match: /brand/i, tone: "pink" },
  { match: /performance\s+marketing|ads|ppc/i, tone: "orange" },
  { match: /crm/i, tone: "cyan" },
  { match: /software|api|erp|integration/i, tone: "indigo" },
  { match: /e-?commerce|shopify/i, tone: "teal" },
  { match: /content|copy/i, tone: "violet" },
  { match: /graphic|ui\/?ux|design/i, tone: "rose" },
  { match: /video|reel|motion/i, tone: "warning" },
  { match: /digital\s+marketing/i, tone: "emerald" }
];

export function resolveServiceTone(serviceName: string | null | undefined): SemanticTone {
  if (!serviceName) return "neutral";
  for (const rule of SERVICE_COLOR_RULES) {
    if (rule.match.test(serviceName)) return rule.tone;
  }
  return "neutral";
}

function def(
  domain: StatusDomain,
  id: string,
  label: string,
  tone: SemanticTone,
  order: number,
  description = "",
  isActive = true
): StatusDefinition {
  return { key: `${domain}.${id}`, id, label, domain, tone, order, description, isActive };
}

export const STATUS_REGISTRY_ENTRIES: readonly StatusDefinition[] = [
  // Lead Temperature (`leads.status` / `leads.temperature`)
  def("lead_temperature", "hot", "Hot", "danger", 1, "High conversion potential requiring immediate action."),
  def("lead_temperature", "warm", "Warm", "orange", 2, "Active engagement requiring regular follow-up."),
  def("lead_temperature", "cold", "Cold", "info", 3, "Lower immediate readiness; scheduled nurturing."),
  def("lead_temperature", "unclassified", "Unclassified", "neutral", 4, "Temperature not yet classified."),

  // Lead Workflow Statuses (`leads.workflow_status`)
  def("lead_workflow", "new", "New", "info", 1, "Newly captured unworked lead."),
  def("lead_workflow", "assigned", "Assigned", "purple", 2, "Assigned to handler for initial outreach."),
  def("lead_workflow", "contacted", "Contacted", "cyan", 3, "Outreach attempted or connected."),
  def("lead_workflow", "interested", "Interested", "success", 4, "Prospect expressed clear buying interest."),
  def("lead_workflow", "follow_up_required", "Follow-up Required", "warning", 5, "Pending scheduled next action."),
  def("lead_workflow", "qualified", "Qualified", "emerald", 6, "Meets commercial qualification criteria."),
  def("lead_workflow", "unreachable", "Unreachable", "neutral", 7, "Multiple outreach attempts unanswered."),
  def("lead_workflow", "nurturing", "Nurturing", "purple", 8, "Long-term nurture sequence."),
  def("lead_workflow", "not_interested", "Not Interested", "danger", 9, "Prospect declined interest."),
  def("lead_workflow", "disqualified", "Disqualified", "danger", 10, "Does not match ICP or invalid contact."),
  def("lead_workflow", "converted", "Converted", "success", 11, "Converted to registered Client record."),
  def("lead_workflow", "archived", "Archived", "neutral", 12, "Soft-archived record.", false),

  // Legacy `leads` domain aliases mapping to Lead Temperature rules cleanly
  def("lead", "hot", "Hot", "danger", 1, "Hot lead temperature."),
  def("lead", "warm", "Warm", "orange", 2, "Warm lead temperature."),
  def("lead", "cold", "Cold", "info", 3, "Cold lead temperature."),

  // Priorities
  def("priority", "critical", "Critical", "danger", 1, "Immediate intervention required."),
  def("priority", "urgent", "Critical", "danger", 1, "Immediate intervention required."),
  def("priority", "high", "High", "orange", 2, "High business priority."),
  def("priority", "medium", "Medium", "warning", 3, "Standard operational priority."),
  def("priority", "low", "Low", "info", 4, "Lower urgency."),
  def("priority", "none", "None", "neutral", 5, "No priority assigned."),

  // Client Lifecycle (`clients.status`)
  def("client", "prospect", "Prospect", "info", 1, "Prospective client registered for discovery."),
  def("client", "registered", "Registered", "cyan", 2, "Client record registered."),
  def("client", "qualified", "Qualified", "emerald", 3, "Commercial fit confirmed."),
  def("client", "active", "Active", "success", 4, "Finalized onboarded active client."),
  def("client", "inactive", "Inactive", "neutral", 5, "Inactive account.", false),
  def("client", "lost", "Lost", "danger", 6, "Lost commercial opportunity.", false),
  def("client", "archived", "Archived", "neutral", 7, "Archived client record.", false),

  // Deals (`deals.stage`)
  def("deal", "new_opportunity", "New Opportunity", "info", 1, "Newly opened commercial deal."),
  def("deal", "meeting_completed", "Meeting Completed", "purple", 2, "Discovery / walkthrough completed."),
  def("deal", "proposal_sent", "Proposal Sent", "info", 3, "Commercial proposal delivered."),
  def("deal", "negotiation", "Negotiation", "warning", 4, "Pricing and scope negotiation."),
  def("deal", "decision_pending", "Decision Pending", "orange", 5, "Awaiting final client sign-off."),
  def("deal", "on_hold", "On Hold", "neutral", 6, "Temporarily paused deal."),
  def("deal", "won", "Won", "success", 7, "Commercial agreement won."),
  def("deal", "lost", "Lost", "danger", 8, "Deal closed as lost.", false),

  // Transfers (`client_transfers.status`)
  def("transfer", "requested", "Requested", "info", 1, "Transfer requested."),
  def("transfer", "pending_approval", "Pending Approval", "warning", 2, "Awaiting Manager or Ops approval."),
  def("transfer", "approved", "Approved", "success", 3, "Approved for recipient acceptance."),
  def("transfer", "pending_acceptance", "Awaiting Acceptance", "purple", 4, "Awaiting recipient acceptance."),
  def("transfer", "accepted", "Accepted", "emerald", 5, "Accepted; ownership updated."),
  def("transfer", "rejected", "Rejected", "danger", 6, "Transfer declined or rejected.", false),
  def("transfer", "cancelled", "Cancelled", "neutral", 7, "Cancelled before completion.", false),

  // Activities & Follow-ups (`activities` timing + outcome)
  def("activity", "upcoming", "Upcoming", "info", 1, "Scheduled future follow-up."),
  def("activity", "due_today", "Due Today", "orange", 2, "Follow-up due today."),
  def("activity", "overdue", "Overdue", "danger", 3, "Scheduled date has passed."),
  def("activity", "completed", "Completed", "success", 4, "Completed activity."),
  def("activity", "rescheduled", "Rescheduled", "purple", 5, "Rescheduled follow-up."),
  def("activity", "cancelled", "Cancelled", "neutral", 6, "Cancelled activity.", false),
  def("activity", "connected", "Connected", "success", 10, "Call connected with contact."),
  def("activity", "interested", "Interested", "emerald", 11, "Contact expressed interest."),
  def("activity", "callback", "Callback", "purple", 12, "Callback requested."),
  def("activity", "follow_up_scheduled", "Follow-up Scheduled", "info", 13, "Next touchpoint scheduled."),
  def("activity", "no_answer", "No Answer", "neutral", 14, "Call went unanswered."),
  def("activity", "busy", "Busy", "warning", 15, "Line busy."),
  def("activity", "not_interested", "Not Interested", "danger", 16, "Prospect not interested."),
  def("activity", "corrected", "Corrected", "purple", 17, "Manager/Ops audit correction applied."),

  // Meetings (`meetings.status`)
  def("meeting", "scheduled", "Scheduled", "info", 1, "Upcoming scheduled meeting."),
  def("meeting", "confirmed", "Confirmed", "cyan", 2, "Attendance confirmed."),
  def("meeting", "in_progress", "In Progress", "purple", 3, "Meeting currently underway."),
  def("meeting", "completed", "Completed", "success", 4, "Meeting held and recorded."),
  def("meeting", "rescheduled", "Rescheduled", "warning", 5, "Moved to a new slot."),
  def("meeting", "cancelled", "Cancelled", "neutral", 6, "Cancelled meeting.", false),
  def("meeting", "no_show", "No Show", "danger", 7, "Attendees did not join."),

  // Proposals (`proposals.status`)
  def("proposal", "draft", "Draft", "neutral", 1, "Editable internal draft."),
  def("proposal", "under_review", "Under Review", "purple", 2, "Internal commercial review."),
  def("proposal", "approval_pending", "Approval Pending", "warning", 3, "Pending approval."),
  def("proposal", "approved", "Approved", "success", 4, "Approved to send."),
  def("proposal", "sent", "Sent", "info", 5, "Delivered to prospective client."),
  def("proposal", "accepted", "Accepted", "emerald", 6, "Signed/accepted by client."),
  def("proposal", "rejected", "Rejected", "danger", 7, "Declined by client.", false),
  def("proposal", "expired", "Expired", "orange", 8, "Validity lapsed.", false),

  // Client Onboarding & Operations (`clients.onboarding_status`)
  def("onboarding", "not_started", "Not Started", "neutral", 1, "Awaiting Deal Won trigger."),
  def("onboarding", "pending_requirements", "Pending Requirements", "warning", 2, "Missing service scope details."),
  def("onboarding", "in_progress", "In Progress", "info", 3, "Commercial onboarding form underway."),
  def("onboarding", "documents_pending", "Documents Pending", "orange", 4, "Awaiting GST/signed terms."),
  def("onboarding", "under_review", "Under Review", "purple", 5, "Under commercial review."),
  def("onboarding", "awaiting_handover", "Ready for Handover", "cyan", 6, "Pending Operations handover acknowledgment."),
  def("onboarding", "completed", "Completed", "success", 7, "Delivery handover acknowledged."),
  def("onboarding", "blocked", "Blocked", "danger", 8, "Blocked pending resolution."),

  // Employees (`profiles.employment_status`)
  def("employee", "active", "Active", "success", 1, "Active employee account."),
  def("employee", "invited", "Invited", "info", 2, "Provisioned account awaiting first login."),
  def("employee", "on_notice", "Notice Period", "orange", 3, "Serving notice period."),
  def("employee", "inactive", "Inactive", "neutral", 4, "Disabled employee account.", false),
  def("employee", "exited", "Exited", "danger", 5, "Exited organization.", false),

  // Employee Authentication Account Status (`profiles.account_status`)
  def("account_status", "not_created", "Account Not Created", "neutral", 1, "No Supabase Auth login provisioned yet."),
  def("account_status", "pending_activation", "Pending Activation", "info", 2, "Onboarding pending Admin activation."),
  def("account_status", "active", "Account Active", "success", 3, "Authenticated EOS access enabled."),
  def("account_status", "password_setup_required", "Password Setup Required", "warning", 4, "Temporary password issued; employee must change password at login."),
  def("account_status", "suspended", "Suspended", "orange", 5, "Login temporarily suspended by Admin."),
  def("account_status", "disabled", "Disabled", "neutral", 6, "Login disabled.", false),
  def("account_status", "revoked", "Revoked", "danger", 7, "Access permanently revoked.", false),

  // Recruitment (`candidates.stage` & `job_openings.status`)
  def("candidate", "applied", "Applied", "info", 1, "New application received."),
  def("candidate", "screening", "Screening", "cyan", 2, "HR screening underway."),
  def("candidate", "interview", "Interview", "indigo", 3, "Interview rounds scheduled."),
  def("candidate", "offer", "Offer Pending", "warning", 4, "Offer extended."),
  def("candidate", "joined", "Joined", "success", 5, "Joined organization."),
  def("candidate", "rejected", "Rejected", "danger", 6, "Application declined.", false),

  def("job_opening", "open", "Open", "success", 1, "Actively hiring."),
  def("job_opening", "paused", "Paused", "warning", 2, "Temporarily paused."),
  def("job_opening", "on_hold", "On Hold", "warning", 2, "Temporarily paused."),
  def("job_opening", "draft", "Draft", "neutral", 3, "Unpublished requisition."),
  def("job_opening", "closed", "Closed", "neutral", 4, "Requisition closed.", false),

  // HR Documents (`employee_documents.verification_status`)
  def("hr_document", "uploaded", "Uploaded", "info", 1, "Uploaded and awaiting HR queue."),
  def("hr_document", "pending", "Verification Pending", "warning", 2, "Awaiting HR review."),
  def("hr_document", "verified", "Verified", "success", 3, "Verified by HR/Admin."),
  def("hr_document", "rejected", "Invalid / Rejected", "danger", 4, "Rejected by HR.", false),
  def("hr_document", "expired", "Expired", "orange", 5, "Document expired."),
  def("hr_document", "missing", "Missing", "danger", 6, "Required document missing."),

  // Daily Updates (`daily_updates.status`)
  def("daily_update", "not_submitted", "Not Submitted", "danger", 1, "Report not yet submitted."),
  def("daily_update", "not_due", "Not Due Yet", "neutral", 2, "Reporting window still open."),
  def("daily_update", "draft", "Draft", "neutral", 3, "Unsaved draft."),
  def("daily_update", "submitted_on_time", "Submitted On Time", "info", 4, "Submitted before 7:00 PM IST."),
  def("daily_update", "submitted_late", "Submitted Late", "orange", 5, "Submitted after 7:00 PM IST."),
  def("daily_update", "reviewed", "Reviewed", "success", 6, "Reviewed by Manager/Admin/HR."),

  // Excel Imports (`lead_uploads` / row statuses)
  def("import", "uploaded", "Uploaded", "info", 1, "Spreadsheet stored."),
  def("import", "previewed", "Ready to Import", "cyan", 2, "Preview validated."),
  def("import", "processing", "Processing", "info", 3, "Batch committing."),
  def("import", "completed", "Completed", "success", 4, "Committed cleanly."),
  def("import", "failed", "Failed", "danger", 5, "Import failed.", false),
  def("import", "valid", "Valid", "success", 10, "Row passes validation."),
  def("import", "duplicate", "Duplicate", "warning", 11, "Matches existing fingerprint."),
  def("import", "mapped", "Mapped", "success", 12, "Column mapped."),
  def("import", "optional", "Optional", "info", 13, "Optional unmapped column."),

  // Notifications & System
  def("notification", "unread", "Unread", "purple", 1, "Unread alert."),
  def("notification", "read", "Read", "neutral", 2, "Read alert."),
  def("system", "primary", "Primary", "brand", 1, "Primary contact."),
  def("system", "archived", "Archived", "neutral", 99, "Archived record.", false),

  // Attendance Statuses
  def("attendance", "present", "Present", "success", 1, "Checked in within schedule."),
  def("attendance", "late_check_in", "Late Check-in", "warning", 2, "Checked in after grace window."),
  def("attendance", "early_check_out", "Early Check-out", "orange", 3, "Checked out before shift completion."),
  def("attendance", "half_day", "Half Day", "info", 4, "Completed half-day working duration."),
  def("attendance", "absent", "Absent", "danger", 5, "No check-in and no approved leave/holiday."),
  def("attendance", "on_leave", "On Leave", "purple", 6, "Approved employee leave."),
  def("attendance", "holiday", "Holiday", "cyan", 7, "Declared company or public holiday."),
  def("attendance", "weekly_off", "Weekly Off", "neutral", 8, "Scheduled weekly off day."),
  def("attendance", "pending_review", "Pending Review", "warning", 9, "Incomplete check-out or discrepancy awaiting review."),

  // Presence Statuses (System Activity Signal)
  def("presence", "online", "Online", "success", 1, "Active EOS session within activity threshold."),
  def("presence", "away", "Away", "warning", 2, "Signed in but inactive past idle threshold."),
  def("presence", "offline", "Offline", "neutral", 3, "No active confirmed EOS session."),

  // Work Location Statuses
  def("work_location", "in_office", "In Office", "success", 1, "Working from office."),
  def("work_location", "work_from_home", "Work From Home", "info", 2, "Working remotely / WFH."),
  def("work_location", "out_of_office", "Out of Office", "warning", 3, "Away / external assignment."),
  def("work_location", "client_location", "Client Location", "indigo", 4, "Working on-site at client location."),
  def("work_location", "on_leave", "On Leave", "purple", 5, "Employee on approved leave."),
  def("work_location", "not_confirmed", "Not Confirmed", "neutral", 6, "Work location not confirmed yet."),

  // Availability Statuses
  def("availability", "available", "Available", "success", 1, "Checked in and ready to collaborate."),
  def("availability", "busy", "Busy", "warning", 2, "Focused work / busy."),
  def("availability", "in_meeting", "In a Meeting", "indigo", 3, "Currently in a meeting."),
  def("availability", "on_break", "On Break", "orange", 4, "Currently on an attendance break."),
  def("availability", "do_not_disturb", "Do Not Disturb", "danger", 5, "Do not disturb mode enabled."),
  def("availability", "checked_out", "Checked Out", "neutral", 6, "Checked out for the day."),
  def("availability", "unavailable", "Unavailable", "danger", 7, "On leave or inactive."),

  // Leave, Work Arrangement & Correction Approvals
  def("leave", "pending", "Pending Approval", "warning", 1, "Awaiting manager/HR approval."),
  def("leave", "approved", "Approved", "success", 2, "Approved."),
  def("leave", "rejected", "Rejected", "danger", 3, "Rejected.", false),
  def("leave", "cancelled", "Cancelled", "neutral", 4, "Cancelled by employee.", false),
  def("work_arrangement", "pending", "Pending Approval", "warning", 1, "Awaiting manager/HR approval."),
  def("work_arrangement", "approved", "Approved", "success", 2, "Approved."),
  def("work_arrangement", "rejected", "Rejected", "danger", 3, "Rejected.", false),
  def("work_arrangement", "cancelled", "Cancelled", "neutral", 4, "Cancelled.", false),
  def("correction", "pending", "Pending Review", "warning", 1, "Attendance correction awaiting approval."),
  def("correction", "approved", "Approved", "success", 2, "Attendance correction applied."),
  def("correction", "rejected", "Rejected", "danger", 3, "Attendance correction rejected.", false)
] as const;

const REGISTRY_BY_KEY = new Map<string, StatusDefinition>();
const REGISTRY_BY_ID = new Map<string, StatusDefinition>();
for (const entry of STATUS_REGISTRY_ENTRIES) {
  REGISTRY_BY_KEY.set(entry.key, entry);
  if (!REGISTRY_BY_ID.has(entry.id)) {
    REGISTRY_BY_ID.set(entry.id, entry);
  }
}

export function resolveSemanticStatus(
  rawValue: string | null | undefined,
  domain?: StatusDomain
): {
  key: string;
  id: string;
  label: string;
  tone: SemanticTone;
  domain: StatusDomain | "unknown";
  isFallback: boolean;
} {
  const normalized = (rawValue ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!normalized) {
    return {
      key: "unknown.empty",
      id: "unknown",
      label: "Unknown",
      tone: "neutral",
      domain: domain ?? "unknown",
      isFallback: true
    };
  }

  if (domain) {
    const exact = REGISTRY_BY_KEY.get(`${domain}.${normalized}`);
    if (exact) {
      return { key: exact.key, id: exact.id, label: exact.label, tone: exact.tone, domain: exact.domain, isFallback: false };
    }
  }

  const byId = REGISTRY_BY_ID.get(normalized);
  if (byId) {
    return { key: byId.key, id: byId.id, label: byId.label, tone: byId.tone, domain: byId.domain, isFallback: false };
  }

  return {
    key: `${domain ?? "unknown"}.${normalized}`,
    id: normalized,
    label: normalized.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
    tone: "neutral",
    domain: domain ?? "unknown",
    isFallback: true
  };
}

// ============================================================================
// Centralized KPI Performance Engine
// ============================================================================

export type KpiDirection = "higher_is_better" | "lower_is_better" | "binary_completion" | "compliance_percentage";

/**
 * Performance classification ids. Ids are persisted/legacy-stable (`target_achieved`,
 * `needs_improvement`); user-facing labels follow the approved EOS wording
 * ("Achieved", "Needs Attention"). `not_configured` = no valid target;
 * `insufficient_data` = not enough verified information to evaluate;
 * `not_evaluated` = legacy alias kept for existing callers.
 */
export type KpiPerformanceLevel =
  | "exceptional"
  | "target_achieved"
  | "on_track"
  | "needs_improvement"
  | "below_target"
  | "critical"
  | "not_configured"
  | "insufficient_data"
  | "not_evaluated";

export interface KpiThresholdsConfig {
  exceptional: number;
  target_achieved: number;
  on_track: number;
  needs_improvement: number;
  below_target: number;
}

export const DEFAULT_KPI_THRESHOLDS: KpiThresholdsConfig = {
  exceptional: 120,
  target_achieved: 100,
  on_track: 80,
  needs_improvement: 60,
  below_target: 40
};

export const KPI_LEVEL_META: Record<
  KpiPerformanceLevel,
  { id: KpiPerformanceLevel; label: string; tone: SemanticTone; rank: number }
> = {
  exceptional: { id: "exceptional", label: "Exceptional", tone: "emerald", rank: 6 },
  target_achieved: { id: "target_achieved", label: "Achieved", tone: "success", rank: 5 },
  on_track: { id: "on_track", label: "On Track", tone: "info", rank: 4 },
  needs_improvement: { id: "needs_improvement", label: "Needs Attention", tone: "warning", rank: 3 },
  below_target: { id: "below_target", label: "Below Target", tone: "orange", rank: 2 },
  critical: { id: "critical", label: "Critical", tone: "danger", rank: 1 },
  not_configured: { id: "not_configured", label: "Not Configured", tone: "neutral", rank: 0 },
  insufficient_data: { id: "insufficient_data", label: "Insufficient Data", tone: "neutral", rank: 0 },
  not_evaluated: { id: "not_evaluated", label: "Not Evaluated", tone: "neutral", rank: 0 }
};

export interface KpiEvaluationInput {
  actual: number | null | undefined;
  target: number | null | undefined;
  direction?: KpiDirection;
  thresholds?: Partial<KpiThresholdsConfig>;
  /** Optional partial period adjustment: e.g. elapsedWorkingDays / totalWorkingDays in (0, 1]. */
  elapsedPeriodRatio?: number | null;
}

export interface KpiEvaluationResult {
  level: KpiPerformanceLevel;
  label: string;
  tone: SemanticTone;
  achievementPercent: number | null;
  progressBarPercent: number;
  effectiveTarget: number | null;
  remaining: number | null;
  isEvaluated: boolean;
}

/**
 * Classifies a RAW (unrounded) score. Callers must never classify a display-rounded
 * value: 79.96% rounds to "80.0%" for display but remains Needs Attention.
 */
export function classifyByPercent(pct: number, t: KpiThresholdsConfig = DEFAULT_KPI_THRESHOLDS): KpiPerformanceLevel {
  if (pct >= t.exceptional) return "exceptional";
  if (pct >= t.target_achieved) return "target_achieved";
  if (pct >= t.on_track) return "on_track";
  if (pct >= t.needs_improvement) return "needs_improvement";
  if (pct >= t.below_target) return "below_target";
  return "critical";
}

export function evaluateKpiPerformance(input: KpiEvaluationInput): KpiEvaluationResult {
  const direction = input.direction ?? "higher_is_better";
  const thresholds: KpiThresholdsConfig = { ...DEFAULT_KPI_THRESHOLDS, ...(input.thresholds ?? {}) };
  const rawActual = input.actual;
  const rawTarget = input.target;

  if (
    rawActual == null ||
    rawTarget == null ||
    !Number.isFinite(rawActual) ||
    !Number.isFinite(rawTarget) ||
    rawActual < 0
  ) {
    return {
      level: "not_evaluated",
      label: KPI_LEVEL_META.not_evaluated.label,
      tone: KPI_LEVEL_META.not_evaluated.tone,
      achievementPercent: null,
      progressBarPercent: 0,
      effectiveTarget: null,
      remaining: null,
      isEvaluated: false
    };
  }

  if (direction === "binary_completion") {
    if (rawTarget <= 0) {
      return {
        level: "not_evaluated",
        label: KPI_LEVEL_META.not_evaluated.label,
        tone: KPI_LEVEL_META.not_evaluated.tone,
        achievementPercent: null,
        progressBarPercent: 0,
        effectiveTarget: null,
        remaining: null,
        isEvaluated: false
      };
    }
    const done = rawActual >= rawTarget;
    const pct = done ? 100 : 0;
    const level: KpiPerformanceLevel = done ? "target_achieved" : "critical";
    return {
      level,
      label: KPI_LEVEL_META[level].label,
      tone: KPI_LEVEL_META[level].tone,
      achievementPercent: pct,
      progressBarPercent: pct,
      effectiveTarget: rawTarget,
      remaining: Math.max(0, rawTarget - rawActual),
      isEvaluated: true
    };
  }

  if (direction === "lower_is_better") {
    // Lower is better against an acceptable limit (`target`). Negative limits are invalid.
    if (rawTarget < 0) {
      return {
        level: "not_evaluated",
        label: KPI_LEVEL_META.not_evaluated.label,
        tone: KPI_LEVEL_META.not_evaluated.tone,
        achievementPercent: null,
        progressBarPercent: 0,
        effectiveTarget: null,
        remaining: null,
        isEvaluated: false
      };
    }
    // Zero limit: exact 0 hits 100% target achieved; anything > 0 degrades cleanly.
    let pct: number;
    if (rawTarget === 0) {
      pct = rawActual === 0 ? 100 : Math.max(0, Math.round(100 - rawActual * 20));
    } else if (rawActual === 0) {
      pct = thresholds.exceptional;
    } else {
      // Score rises above 100 when actual < acceptable limit, drops cleanly when actual > limit
      pct = (rawTarget / rawActual) * 100;
    }
    const level = classifyByPercent(pct, thresholds);
    return {
      level,
      label: KPI_LEVEL_META[level].label,
      tone: KPI_LEVEL_META[level].tone,
      achievementPercent: Number(pct.toFixed(1)),
      progressBarPercent: Math.min(100, Math.max(0, Math.round(pct))),
      effectiveTarget: rawTarget,
      remaining: Math.max(0, rawActual - rawTarget),
      isEvaluated: true
    };
  }

  // higher_is_better & compliance_percentage
  if (rawTarget <= 0) {
    return {
      level: "not_evaluated",
      label: KPI_LEVEL_META.not_evaluated.label,
      tone: KPI_LEVEL_META.not_evaluated.tone,
      achievementPercent: null,
      progressBarPercent: 0,
      effectiveTarget: null,
      remaining: null,
      isEvaluated: false
    };
  }

  const ratio =
    input.elapsedPeriodRatio != null &&
    Number.isFinite(input.elapsedPeriodRatio) &&
    input.elapsedPeriodRatio > 0 &&
    input.elapsedPeriodRatio <= 1
      ? input.elapsedPeriodRatio
      : 1;

  const effectiveTarget = Math.max(1, Number((rawTarget * ratio).toFixed(2)));
  const rawPercent = (rawActual / effectiveTarget) * 100;
  const achievementPercent = Number(rawPercent.toFixed(1));
  const level = classifyByPercent(rawPercent, thresholds);

  return {
    level,
    label: KPI_LEVEL_META[level].label,
    tone: KPI_LEVEL_META[level].tone,
    achievementPercent,
    progressBarPercent: Math.min(100, Math.max(0, Math.round(achievementPercent))),
    effectiveTarget,
    remaining: Math.max(0, Math.ceil(effectiveTarget - rawActual)),
    isEvaluated: true
  };
}

/**
 * Classifies a scheduled follow-up or meeting date against the Asia/Kolkata day boundary.
 * Completed or cancelled records are never flagged overdue.
 */
export function evaluateFollowUpTiming(
  scheduledAtIso: string | null | undefined,
  opts: { isCompleted?: boolean; isCancelled?: boolean; now?: Date } = {}
): { state: "completed" | "cancelled" | "overdue" | "due_today" | "upcoming" | "none"; label: string; tone: SemanticTone } {
  if (opts.isCancelled) return { state: "cancelled", label: "Cancelled", tone: "neutral" };
  if (opts.isCompleted) return { state: "completed", label: "Completed", tone: "success" };
  if (!scheduledAtIso) return { state: "none", label: "No Date", tone: "neutral" };

  const target = new Date(scheduledAtIso);
  if (Number.isNaN(target.getTime())) return { state: "none", label: "Invalid Date", tone: "neutral" };

  const istFormat = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  });
  const now = opts.now ?? new Date();
  const todayIst = istFormat.format(now);
  const targetDayIst = istFormat.format(target);

  if (targetDayIst === todayIst) {
    return target.getTime() < now.getTime()
      ? { state: "overdue", label: "Overdue Today", tone: "danger" }
      : { state: "due_today", label: "Due Today", tone: "orange" };
  }
  if (targetDayIst < todayIst) {
    return { state: "overdue", label: "Overdue", tone: "danger" };
  }
  return { state: "upcoming", label: "Upcoming", tone: "info" };
}
