import { z } from "zod";

export const uuidSchema = z.string().uuid("Invalid UUID identifier");

export const appRoleSchema = z.enum([
  "admin",
  "ops_manager",
  "manager",
  "hr",
  "sdr",
  "bdm",
  "sales"
]);

export const employmentStatusSchema = z.enum([
  "invited",
  "active",
  "on_notice",
  "inactive",
  "exited"
]);

export const leadStatusSchema = z.enum(["cold", "warm", "hot"]);
export const leadTemperatureSchema = z.enum(["hot", "warm", "cold", "unclassified"]);
export const leadWorkflowStatusSchema = z.enum([
  "new",
  "assigned",
  "contacted",
  "interested",
  "follow_up_required",
  "qualified",
  "unreachable",
  "nurturing",
  "not_interested",
  "disqualified",
  "converted",
  "archived"
]);
export const leadPrioritySchema = z.enum(["none", "low", "medium", "high", "urgent", "critical"]);
export const entityPrioritySchema = z.enum(["none", "low", "medium", "high", "critical"]);
export const clientStatusSchema = z.enum(["prospect", "active", "inactive", "lost"]);
export const callOutcomeSchema = z.enum([
  "connected",
  "no_answer",
  "callback",
  "interested",
  "not_interested"
]);
export const activityTypeSchema = z.enum([
  "call",
  "email",
  "whatsapp",
  "meeting_scheduled",
  "meeting_held",
  "follow_up"
]);
export const dealStageSchema = z.enum([
  "meeting_completed",
  "proposal_sent",
  "negotiation",
  "won",
  "lost"
]);
export const meetingStatusSchema = z.enum([
  "scheduled",
  "rescheduled",
  "completed",
  "cancelled",
  "no_show"
]);
export const candidateStageSchema = z.enum([
  "applied",
  "screening",
  "interview",
  "offer",
  "joined",
  "rejected"
]);
export const proposalStatusSchema = z.enum(["draft", "sent", "accepted", "rejected"]);

/**
 * Validates HTTP/HTTPS website URLs, rejecting javascript:/data:/file: schemes.
 * Normalizes domain-only inputs (e.g. "acme.example") to "https://acme.example".
 */
export function normalizeAndValidateWebsite(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^(javascript|data|vbscript|file):/i.test(trimmed)) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname || !parsed.hostname.includes(".")) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Rejects impossible calendar dates such as 2026-02-30 or 2026-13-01.
 */
export function isValidIsoCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Indian GSTIN checksum format check (15 alphanumeric characters).
 */
export function isValidIndianGstin(value: string): boolean {
  return /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value.trim().toUpperCase());
}

export const optionalEmailField = z
  .string()
  .trim()
  .max(254, "Email address is too long.")
  .email("Please enter a valid email address.")
  .optional()
  .nullable()
  .or(z.literal(""));

export const optionalWebsiteField = z
  .string()
  .trim()
  .max(255, "Website URL must be 255 characters or fewer.")
  .optional()
  .nullable()
  .refine((val) => !val || Boolean(normalizeAndValidateWebsite(val)), {
    message: "Please enter a valid HTTP or HTTPS website URL."
  });

export const optionalCalendarDateField = z
  .string()
  .trim()
  .optional()
  .nullable()
  .or(z.literal(""))
  .refine((val) => !val || isValidIsoCalendarDate(val), {
    message: "Please enter a valid calendar date (YYYY-MM-DD)."
  });

export const nameField = (label: string, maxLen = 160) =>
  z
    .string()
    .trim()
    .min(2, `${label} must be at least 2 characters.`)
    .max(maxLen, `${label} must be ${maxLen} characters or fewer.`);

/** Minimum length agreed for EOS accounts (was 12 until 2026-12-11). Longer passphrases are recommended. */
export const PASSWORD_MIN_LENGTH = 6;

export const strongPasswordField = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`)
  .max(128, "Password must be 128 characters or fewer.")
  .regex(/[A-Z]/, "Include at least one uppercase letter.")
  .regex(/[a-z]/, "Include at least one lowercase letter.")
  .regex(/[0-9]/, "Include at least one number.");

export const qualifyLeadSchema = z.object({
  status: leadStatusSchema,
  interested: z.boolean(),
  nextFollowUpAt: z.string().datetime().optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable()
});

export const createTransferSchema = z
  .object({
    leadId: uuidSchema,
    clientId: uuidSchema.optional().nullable(),
    toHandlerId: uuidSchema,
    toTeamId: uuidSchema.optional().nullable(),
    reason: z.string().trim().min(5, "Transfer reason must be at least 5 characters.").max(1000),
    requirementSummary: z.string().trim().max(2000).optional().nullable(),
    pendingTasks: z.string().trim().max(2000).optional().nullable(),
    followUpAt: z.string().datetime().optional().nullable(),
    handoverNotes: z.string().trim().max(2000).optional().nullable(),
    supportingFileIds: z.array(uuidSchema).default([]),
    isAdminOverride: z.boolean().default(false),
    overrideReason: z.string().trim().max(1000).optional().nullable()
  })
  .refine((v) => !v.isAdminOverride || Boolean(v.overrideReason?.trim()), {
    message: "Override reason is required for Admin/Ops transfer overrides.",
    path: ["overrideReason"]
  });

export const transferActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve") }),
  z.object({ action: z.literal("accept") }),
  z.object({
    action: z.literal("reject"),
    reason: z.string().trim().min(3, "Rejection reason is required (min 3 characters).").max(500)
  }),
  z.object({
    action: z.literal("cancel"),
    reason: z.string().trim().min(3, "Cancellation reason is required (min 3 characters).").max(500)
  })
]);

export const createActivitySchema = z
  .object({
    leadId: uuidSchema,
    clientId: uuidSchema.optional().nullable(),
    meetingId: uuidSchema.optional().nullable(),
    activityType: activityTypeSchema,
    callOutcome: callOutcomeSchema.optional().nullable(),
    durationSeconds: z.number().int().nonnegative().max(86400).optional().nullable(),
    workAt: z.string().datetime(),
    scheduledFollowUpAt: z.string().datetime().optional().nullable(),
    notes: z.string().trim().max(2000).optional().nullable(),
    externalActivityRef: z.string().trim().max(120).optional().nullable()
  })
  .refine((v) => v.activityType !== "call" || Boolean(v.callOutcome), {
    message: "Call outcome is required when logging a call activity.",
    path: ["callOutcome"]
  });

export const scheduleMeetingSchema = z.object({
  leadId: uuidSchema,
  clientId: uuidSchema.optional().nullable(),
  title: nameField("Meeting title", 200),
  scheduledAt: z.string().datetime("Please select a valid meeting date and time."),
  durationMinutes: z.number().int().min(5).max(480).optional(),
  locationOrLink: z
    .string()
    .trim()
    .max(500)
    .optional()
    .nullable()
    .refine((val) => !val || !/^(javascript|data|vbscript):/i.test(val), {
      message: "Unsafe meeting URL scheme rejected."
    }),
  attendeeIds: z.array(uuidSchema).optional(),
  externalMeetingRef: z.string().trim().max(120).optional().nullable()
});

export const updateMeetingStatusSchema = z
  .object({
    status: z.enum(["rescheduled", "completed", "cancelled", "no_show"]),
    scheduledAt: z.string().datetime().optional(),
    outcomeNotes: z.string().trim().max(2000).optional().nullable(),
    cancelledReason: z.string().trim().max(500).optional().nullable()
  })
  .refine((v) => v.status !== "rescheduled" || Boolean(v.scheduledAt), {
    message: "New date and time is required when rescheduling a meeting.",
    path: ["scheduledAt"]
  })
  .refine((v) => v.status !== "cancelled" || Boolean(v.cancelledReason?.trim()), {
    message: "Cancellation reason is required.",
    path: ["cancelledReason"]
  });

export const createDealSchema = z
  .object({
    leadId: uuidSchema,
    clientId: uuidSchema,
    title: nameField("Deal title", 200),
    stage: dealStageSchema.default("meeting_completed"),
    valuePaise: z.number().int().nonnegative("Deal value cannot be negative.").max(10_000_000_000_00),
    expectedCloseDate: optionalCalendarDateField,
    priority: entityPrioritySchema.optional(),
    lostReason: z.string().trim().max(1000).optional().nullable(),
    notes: z.string().trim().max(2000).optional().nullable()
  })
  .refine((v) => v.stage !== "lost" || Boolean(v.lostReason?.trim()), {
    message: "Lost reason is required when marking a deal Lost.",
    path: ["lostReason"]
  });

export const updateDealStageSchema = z
  .object({
    stage: dealStageSchema,
    lostReason: z.string().trim().max(1000).optional(),
    valuePaise: z.number().int().nonnegative().max(10_000_000_000_00).optional()
  })
  .refine((v) => v.stage !== "lost" || Boolean(v.lostReason?.trim()), {
    message: "Lost reason is mandatory when closing a deal as Lost.",
    path: ["lostReason"]
  });

export const createProposalSchema = z.object({
  dealId: uuidSchema,
  clientId: uuidSchema,
  title: nameField("Proposal title", 200),
  r2FileKey: z.string().trim().min(1).max(500),
  fileName: z.string().trim().min(1).max(255),
  fileSizeBytes: z.number().int().positive().max(15 * 1024 * 1024),
  proposedValuePaise: z.number().int().nonnegative().max(10_000_000_000_00).optional().nullable(),
  status: proposalStatusSchema.default("draft"),
  notes: z.string().trim().max(2000).optional().nullable()
});

export const submitDailyUpdateSchema = z.object({
  workDate: z.string().refine(isValidIsoCalendarDate, "Please choose a valid work date (YYYY-MM-DD)."),
  summary: z.string().trim().min(10, "Work summary must be at least 10 characters.").max(3000),
  accomplishments: z.string().trim().min(5, "Accomplishments must be at least 5 characters.").max(3000),
  blockers: z.string().trim().max(2000).optional().nullable(),
  tomorrowPlan: z.string().trim().min(5, "Tomorrow's plan must be at least 5 characters.").max(3000)
});

export const reviewDailyUpdateSchema = z.object({
  reviewNotes: z.string().trim().max(1000).default("Reviewed")
});

export const finalizeOnboardingSchema = z.object({
  clientId: uuidSchema,
  dealId: uuidSchema,
  gstin: z
    .string()
    .trim()
    .max(20)
    .optional()
    .nullable()
    .or(z.literal(""))
    .refine((val) => !val || isValidIndianGstin(val), {
      message: "Enter a valid 15-character Indian GSTIN (e.g. 29ABCDE1234F1Z5)."
    }),
  billingAddress: z.string().trim().min(5, "Billing address is required (min 5 characters).").max(500),
  services: z
    .array(
      z.object({
        serviceId: uuidSchema.optional().nullable(),
        serviceName: nameField("Service name", 160),
        isCustom: z.boolean().default(false),
        customScope: z.string().trim().max(1000).optional().nullable(),
        negotiatedPricePaise: z.number().int().nonnegative().max(10_000_000_000_00)
      })
    )
    .min(1, "Select at least one service."),
  termsTemplateId: uuidSchema.optional().nullable(),
  termsVersion: z.string().trim().min(1).max(40),
  acceptanceMethod: z.enum(["signed_pdf", "email_link"]),
  acceptedByName: nameField("Client signatory name", 160),
  acceptedByEmail: optionalEmailField,
  signedFileKey: z.string().trim().max(500).optional().nullable(),
  deliveryContactId: uuidSchema
});

export const loginSchema = z.object({
  email: z.string().trim().email("Please enter a valid work email address."),
  password: z.string().min(1, "Password is required.").max(256)
});

/** "Forgot password" request: only the work email; the reply never says whether it exists. */
export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email("Please enter a valid work email address.").max(254)
});

export const changePasswordSchema = z
  .object({
    newPassword: strongPasswordField,
    confirmPassword: z.string().optional()
  })
  .refine((v) => v.confirmPassword === undefined || v.confirmPassword === v.newPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"]
  });

export const changePasswordFormSchema = z
  .object({
    newPassword: strongPasswordField,
    confirmPassword: z.string().min(1, "Please confirm your new password.")
  })
  .refine((v) => v.confirmPassword === v.newPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"]
  });

export const updateRoleAndTeamSchema = z.object({
  role: appRoleSchema.optional(),
  teamId: uuidSchema.optional().nullable(),
  reportingManagerId: uuidSchema.optional().nullable(),
  designation: z.string().trim().max(120).optional().nullable(),
  department: z.string().trim().max(120).optional().nullable(),
  reason: z.string().trim().min(3, "Audit reason is required.").max(500)
});

export const setEmploymentStatusSchema = z.object({
  status: employmentStatusSchema,
  reason: z.string().trim().min(3, "Audit reason is required.").max(500)
});

export const createTeamSchema = z.object({
  name: nameField("Team name", 120),
  code: z
    .string()
    .trim()
    .min(2, "Team code must be at least 2 characters.")
    .max(24)
    .regex(/^[A-Za-z0-9_-]+$/, "Team code can only contain letters, numbers, hyphens, and underscores."),
  description: z.string().trim().max(500).optional().nullable(),
  managerId: uuidSchema.optional().nullable()
});

export const createJobOpeningSchema = z.object({
  title: nameField("Job title", 160),
  department: z.string().trim().max(120).optional().nullable(),
  teamId: uuidSchema.optional().nullable(),
  hiringManagerId: uuidSchema.optional().nullable(),
  openingsCount: z.number().int().min(1).max(200).default(1),
  location: z.string().trim().max(120).optional().nullable(),
  description: z.string().trim().max(3000).optional().nullable()
});

export const scheduleInterviewSchema = z.object({
  candidateId: uuidSchema,
  interviewerId: uuidSchema.optional(),
  roundName: nameField("Round name", 120),
  scheduledAt: z.string().datetime("Please choose a valid interview date and time.")
});

export const exportReportTypeSchema = z.enum([
  "leads",
  "sales_stats",
  "pipeline",
  "transfers",
  "daily_updates",
  "hr_headcount",
  "hr_leave_balances",
  "hr_payroll_register",
  "hr_document_compliance",
  "hr_assets",
  "attendance_daily",
  "attendance_monthly",
  "work_location",
  "employee_sessions"
]);

export const tagColorSchema = z.enum([
  "brand",
  "green",
  "emerald",
  "blue",
  "cyan",
  "purple",
  "violet",
  "indigo",
  "orange",
  "amber",
  "red",
  "rose",
  "pink",
  "teal",
  "slate",
  "gray"
]);

export const tagCategorySchema = z.enum(["general", "service", "source", "custom"]);

export const createTagSchema = z.object({
  name: nameField("Tag name", 60),
  color: tagColorSchema.default("blue"),
  category: tagCategorySchema.default("general"),
  description: z.string().trim().max(240).optional().nullable()
});

export const updateTagSchema = z.object({
  name: nameField("Tag name", 60).optional(),
  color: tagColorSchema.optional(),
  category: tagCategorySchema.optional(),
  description: z.string().trim().max(240).optional().nullable(),
  isActive: z.boolean().optional()
});

export const bulkTagOperationSchema = z.object({
  entityIds: z.array(uuidSchema).min(1, "Select at least one record.").max(200),
  tagIds: z.array(uuidSchema).min(1, "Select at least one tag.").max(30),
  mode: z.enum(["add", "remove"]).default("add")
});

export const updateKpiThresholdsSchema = z
  .object({
    exceptional: z.number().min(50).max(500),
    target_achieved: z.number().min(20).max(300),
    on_track: z.number().min(10).max(200),
    needs_improvement: z.number().min(5).max(150),
    below_target: z.number().min(0).max(100)
  })
  .refine(
    (v) =>
      v.exceptional >= v.target_achieved &&
      v.target_achieved >= v.on_track &&
      v.on_track >= v.needs_improvement &&
      v.needs_improvement >= v.below_target,
    {
      message: "KPI thresholds must be in descending order (Exceptional >= Target >= On Track >= Needs Improvement >= Below Target)."
    }
  );

export const bulkAssignLeadsSchema = z.object({
  leadIds: z.array(uuidSchema).min(1, "Select at least one lead.").max(200),
  toHandlerId: uuidSchema,
  reason: z.string().trim().min(3, "Assignment reason is required (min 3 characters).").max(500)
});

export const archiveReasonSchema = z.object({
  reason: z.string().trim().min(3, "Reason is required (min 3 characters).").max(500)
});

export const updateDealSchema = z.object({
  title: nameField("Deal title", 200).optional(),
  valuePaise: z.number().int().nonnegative().max(10_000_000_000_00).optional(),
  expectedCloseDate: optionalCalendarDateField,
  priority: entityPrioritySchema.optional(),
  notes: z.string().trim().max(2000).optional().nullable(),
  ownerId: uuidSchema.optional()
});

export const updateDraftProposalSchema = z.object({
  title: nameField("Proposal title", 200).optional(),
  proposedValuePaise: z.number().int().nonnegative().max(10_000_000_000_00).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable()
});

export const updateTeamSchema = z.object({
  name: nameField("Team name", 120).optional(),
  description: z.string().trim().max(500).optional().nullable(),
  managerId: uuidSchema.optional().nullable(),
  isActive: z.boolean().optional()
});

export const upsertServiceSchema = z.object({
  id: uuidSchema.optional(),
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[A-Za-z0-9_-]+$/, "Service code may contain letters, numbers, hyphens, and underscores."),
  name: nameField("Service name", 160),
  description: z.string().trim().max(1000).optional().nullable(),
  isStandard: z.boolean().default(true),
  basePricePaise: z.number().int().nonnegative().max(10_000_000_000_00),
  isActive: z.boolean().default(true)
});

export const upsertTermsTemplateSchema = z.object({
  id: uuidSchema.optional(),
  name: nameField("Template name", 160),
  version: z.string().trim().min(1).max(40),
  bodyMarkdown: z.string().trim().min(10, "Terms content must be at least 10 characters.").max(10000),
  isActive: z.boolean().default(true)
});

export const updateJobOpeningSchema = z.object({
  title: nameField("Job title", 160).optional(),
  department: z.string().trim().max(120).optional().nullable(),
  location: z.string().trim().max(120).optional().nullable(),
  openingsCount: z.number().int().min(1).max(200).optional(),
  status: z.enum(["open", "paused", "closed"]).optional(),
  description: z.string().trim().max(3000).optional().nullable()
});

export const updateInterviewSchema = z.object({
  roundName: nameField("Round name", 120).optional(),
  scheduledAt: z.string().datetime("Please choose a valid interview date and time.").optional(),
  status: z.enum(["scheduled", "completed", "cancelled", "no_show"]).optional(),
  feedbackNotes: z.string().trim().max(3000).optional().nullable(),
  rating: z.number().int().min(1).max(5).optional().nullable()
});

export const verifyDocumentSchema = z
  .object({
    status: z.enum(["verified", "rejected"]),
    reason: z.string().trim().max(500).optional().nullable()
  })
  .refine((v) => v.status !== "rejected" || Boolean(v.reason?.trim() && v.reason.trim().length >= 3), {
    message: "Rejection reason is required (min 3 characters).",
    path: ["reason"]
  });

// ---------------------------------------------------------------------------
// Personal work items (My Workspace, Inbox, Planner, Work Board)
// ---------------------------------------------------------------------------
export const WORK_ITEM_LISTS = ["inbox", "todo", "in_progress", "waiting", "blocked", "done"] as const;
export const workItemListSchema = z.enum(WORK_ITEM_LISTS);
export type WorkItemListKey = z.infer<typeof workItemListSchema>;

const workItemTitleField = z
  .string()
  .trim()
  .min(1, "Title is required.")
  .max(200, "Title must be 200 characters or fewer.");

const workItemDueDateField = z
  .string()
  .trim()
  .nullable()
  .optional()
  .or(z.literal(""))
  .refine((val) => !val || isValidIsoCalendarDate(val), { message: "Please choose a valid due date." })
  // Omitted stays undefined ("leave unchanged" on update); "" or null clears.
  .transform((val) => (val === undefined ? undefined : val ? val : null));

const workItemDueTimeField = z
  .string()
  .trim()
  .nullable()
  .optional()
  .or(z.literal(""))
  .refine((val) => !val || /^([01]\d|2[0-3]):[0-5]\d$/.test(val), { message: "Please choose a valid time (HH:MM)." })
  .transform((val) => (val === undefined ? undefined : val ? val : null));

export const workItemChecklistItemSchema = z.object({
  id: z.string().trim().min(1).max(64),
  text: z.string().trim().min(1, "Checklist item cannot be empty.").max(300, "Checklist items must be 300 characters or fewer."),
  done: z.boolean()
});

export const WORK_ITEM_KINDS = ["task", "event", "reminder"] as const;
export type WorkItemKind = (typeof WORK_ITEM_KINDS)[number];
export const workItemKindSchema = z.enum(WORK_ITEM_KINDS);

export const PLANNER_VIEWS = ["month", "week", "day", "agenda"] as const;
export type PlannerViewMode = (typeof PLANNER_VIEWS)[number];
export const plannerViewSchema = z.enum(PLANNER_VIEWS);

export const PLANNER_CATEGORIES = [
  "task",
  "event",
  "meeting",
  "follow_up",
  "daily_report",
  "onboarding",
  "commercial",
  "interview",
  "leave",
  "wfh",
  "out_of_office",
  "holiday"
] as const;
export type PlannerCategory = (typeof PLANNER_CATEGORIES)[number];

const workTypeField = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]{1,39}$/, "Work type must be lowercase letters, digits or underscores.");
const acceptanceCriteriaField = z
  .string()
  .trim()
  .max(4000, "Acceptance criteria must be 4,000 characters or fewer.")
  .optional()
  .nullable();
const estimatedMinutesField = z.number().int().min(1).max(100000).optional().nullable();

/** Registered work types. Stored as stable identifiers; labels are display-only. */
export const WORK_TYPES = [
  "general",
  "creative",
  "development",
  "bug_fix",
  "sales_activity",
  "lead_follow_up",
  "client_work",
  "operations",
  "hr_activity",
  "technical_support",
  "improvement_action"
] as const;
export type WorkType = (typeof WORK_TYPES)[number];

export const createWorkItemSchema = z
  .object({
    title: workItemTitleField,
    description: z.string().trim().max(5000, "Description must be 5,000 characters or fewer.").optional().nullable(),
    listKey: workItemListSchema.default("inbox"),
    itemKind: workItemKindSchema.default("task"),
    priority: entityPrioritySchema.default("none"),
    startDate: workItemDueDateField,
    dueDate: workItemDueDateField,
    dueTime: workItemDueTimeField,
    endTime: workItemDueTimeField,
    isAllDay: z.boolean().optional(),
    reminderMinutes: z.number().int().min(0).max(10080).optional().nullable(),
    customListId: z.string().trim().max(64).optional().nullable(),
    tagIds: z.array(uuidSchema).max(12).optional(),
    attachmentIds: z.array(uuidSchema).max(20).optional(),
    isPrivate: z.boolean().default(false),
    ownerId: uuidSchema.optional().nullable(),
    relatedEntityType: z.enum(["lead", "client", "deal", "meeting"]).optional().nullable(),
    relatedEntityId: uuidSchema.optional().nullable(),
    projectId: uuidSchema.optional().nullable(),
    serviceId: uuidSchema.optional().nullable(),
    workType: workTypeField.optional(),
    acceptanceCriteria: acceptanceCriteriaField,
    estimatedMinutes: estimatedMinutesField,
    reviewRequired: z.boolean().default(false),
    reviewerId: uuidSchema.optional().nullable()
  })
  .refine((v) => !v.reviewRequired || Boolean(v.reviewerId), { message: "Choose who will review this work.", path: ["reviewerId"] })
  .refine((v) => !(v.reviewRequired && v.listKey === "done"), { message: "Work that needs review can't start as completed.", path: ["listKey"] })
  .refine((v) => !v.dueTime || Boolean(v.dueDate || v.startDate), { message: "Pick a date before choosing a time.", path: ["dueTime"] })
  .refine((v) => !v.endTime || Boolean(v.dueTime), { message: "Select a start time before setting an end time.", path: ["endTime"] })
  .refine((v) => !v.dueTime || !v.endTime || v.endTime >= v.dueTime, {
    message: "End time must be after start time.",
    path: ["endTime"]
  })
  .refine((v) => !v.startDate || !v.dueDate || v.startDate <= v.dueDate, {
    message: "Start date must be on or before end date.",
    path: ["startDate"]
  })
  .refine((v) => Boolean(v.relatedEntityType) === Boolean(v.relatedEntityId), {
    message: "Related record is incomplete.",
    path: ["relatedEntityId"]
  });
export type CreateWorkItemInput = z.input<typeof createWorkItemSchema>;

export const updateWorkItemSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    title: workItemTitleField.optional(),
    description: z.string().trim().max(5000, "Description must be 5,000 characters or fewer.").optional().nullable(),
    itemKind: workItemKindSchema.optional(),
    priority: entityPrioritySchema.optional(),
    startDate: workItemDueDateField,
    dueDate: workItemDueDateField,
    dueTime: workItemDueTimeField,
    endTime: workItemDueTimeField,
    isAllDay: z.boolean().optional(),
    reminderMinutes: z.number().int().min(0).max(10080).optional().nullable(),
    customListId: z.string().trim().max(64).optional().nullable(),
    tagIds: z.array(uuidSchema).max(12).optional(),
    attachmentIds: z.array(uuidSchema).max(20).optional(),
    isPrivate: z.boolean().optional(),
    checklist: z.array(workItemChecklistItemSchema).max(50, "A checklist can have at most 50 items.").optional(),
    workType: workTypeField.optional(),
    acceptanceCriteria: acceptanceCriteriaField,
    estimatedMinutes: estimatedMinutesField,
    reviewRequired: z.boolean().optional(),
    reviewerId: uuidSchema.optional().nullable()
  })
  .refine((v) => v.dueTime === undefined || !v.dueTime || v.dueDate !== null, {
    message: "Pick a date before choosing a time.",
    path: ["dueTime"]
  })
  .refine((v) => !v.dueTime || !v.endTime || v.endTime >= v.dueTime, {
    message: "End time must be after start time.",
    path: ["endTime"]
  })
  .refine((v) => !v.startDate || !v.dueDate || v.startDate <= v.dueDate, {
    message: "Start date must be on or before end date.",
    path: ["startDate"]
  });
export type UpdateWorkItemInput = z.input<typeof updateWorkItemSchema>;

export const moveWorkItemSchema = z.object({
  expectedVersion: z.number().int().positive(),
  listKey: workItemListSchema,
  position: z.number().finite("Invalid card position.").min(-1e12).max(1e12),
  customListId: z.string().trim().max(64).optional().nullable()
});
export type MoveWorkItemInput = z.infer<typeof moveWorkItemSchema>;

export const workBoardColumnConfigSchema = z.object({
  key: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(60),
  listKey: workItemListSchema,
  tone: z.enum(["neutral", "info", "brand", "warning", "danger", "success"]).default("neutral"),
  archived: z.boolean().default(false),
  isCore: z.boolean().default(false)
});
export type WorkBoardColumnConfig = z.infer<typeof workBoardColumnConfigSchema>;

export const updateWorkspacePreferencesSchema = z.object({
  plannerDefaultView: plannerViewSchema.optional(),
  plannerVisibleCategories: z.array(z.enum(PLANNER_CATEGORIES)).max(12).optional(),
  boardFavorite: z.boolean().optional(),
  boardColumns: z.array(workBoardColumnConfigSchema).max(24).optional()
});
export type UpdateWorkspacePreferencesInput = z.infer<typeof updateWorkspacePreferencesSchema>;

export const workItemCommentSchema = z.object({
  body: z.string().trim().min(1, "Comment cannot be empty.").max(4000, "Comments must be 4,000 characters or fewer.")
});

// ============================================================================
// Attendance, Presence, Leave & Work Schedule Schemas
// ============================================================================

export const workLocationSchema = z.enum([
  "in_office",
  "work_from_home",
  "out_of_office",
  "client_location",
  "on_leave",
  "not_confirmed"
]);

export const availabilityStatusSchema = z.enum([
  "available",
  "busy",
  "in_meeting",
  "on_break",
  "do_not_disturb",
  "checked_out",
  "unavailable"
]);

export const presenceStatusSchema = z.enum(["online", "away", "offline"]);

export const breakTypeSchema = z.enum(["short_break", "lunch", "personal", "meeting_break"]);

export const attendanceCheckInSchema = z.object({
  workLocation: workLocationSchema.default("in_office"),
  notes: z.string().trim().max(500).optional().nullable(),
  source: z.enum(["manual_button", "session_auto"]).default("manual_button")
});

export const attendanceCheckOutSchema = z.object({
  notes: z.string().trim().max(500).optional().nullable()
});

export const startBreakSchema = z.object({
  breakType: breakTypeSchema.default("short_break"),
  notes: z.string().trim().max(300).optional().nullable()
});

export const updateMyStatusSchema = z.object({
  presenceOverride: presenceStatusSchema.optional().nullable(),
  workLocation: workLocationSchema.optional(),
  availabilityOverride: availabilityStatusSchema.optional().nullable(),
  manualStatusNote: z.string().trim().max(160).optional().nullable()
});

export const createWorkArrangementSchema = z
  .object({
    arrangementType: z.enum(["work_from_home", "out_of_office", "client_location", "onsite_visit"]),
    startDate: z.string().refine(isValidIsoCalendarDate, "Enter a valid start date."),
    endDate: z.string().refine(isValidIsoCalendarDate, "Enter a valid end date."),
    startTime: workItemDueTimeField,
    endTime: workItemDueTimeField,
    locationLabel: z.string().trim().max(200).optional().nullable(),
    reason: z.string().trim().min(3, "Reason is required (min 3 characters).").max(500)
  })
  .refine((v) => v.endDate >= v.startDate, { message: "End date must be on or after start date.", path: ["endDate"] })
  .refine((v) => !v.startTime || !v.endTime || v.endTime >= v.startTime, {
    message: "End time must be after start time.",
    path: ["endTime"]
  });

export const reviewRequestSchema = z.object({
  decision: z.enum(["approve", "reject", "cancel"]),
  reviewNotes: z.string().trim().max(500).optional().nullable()
});

export const createLeaveRequestSchema = z
  .object({
    leaveType: z.enum(["casual", "sick", "earned", "unpaid", "optional_holiday", "compensatory"]),
    startDate: z.string().refine(isValidIsoCalendarDate, "Enter a valid start date."),
    endDate: z.string().refine(isValidIsoCalendarDate, "Enter a valid end date."),
    isHalfDay: z.boolean().default(false),
    halfDayPart: z.enum(["first_half", "second_half"]).optional().nullable(),
    reason: z.string().trim().min(3, "Reason is required (min 3 characters).").max(500)
  })
  .refine((v) => v.endDate >= v.startDate, { message: "End date must be on or after start date.", path: ["endDate"] })
  .refine((v) => !v.isHalfDay || v.startDate === v.endDate, {
    message: "Half-day leave must start and end on the same date.",
    path: ["endDate"]
  });

export const submitAttendanceCorrectionSchema = z
  .object({
    attendanceDate: z.string().refine(isValidIsoCalendarDate, "Enter a valid attendance date."),
    requestedCheckInAt: z.string().datetime({ offset: true }).optional().nullable(),
    requestedCheckOutAt: z.string().datetime({ offset: true }).optional().nullable(),
    requestedBreakMinutes: z.number().int().min(0).max(480).optional().nullable(),
    requestedLocation: workLocationSchema.optional().nullable(),
    reason: z.string().trim().min(5, "Correction reason is required (min 5 characters).").max(500)
  })
  .refine(
    (v) =>
      !v.requestedCheckInAt ||
      !v.requestedCheckOutAt ||
      new Date(v.requestedCheckOutAt).getTime() >= new Date(v.requestedCheckInAt).getTime(),
    { message: "Check-out time must be on or after check-in time.", path: ["requestedCheckOutAt"] }
  );

export const upsertWorkScheduleSchema = z.object({
  id: uuidSchema.optional(),
  name: nameField("Schedule name", 120),
  code: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9_-]+$/, "Code may use letters, numbers, hyphens, or underscores."),
  teamId: uuidSchema.optional().nullable(),
  userId: uuidSchema.optional().nullable(),
  isDefault: z.boolean().default(false),
  shiftStartTime: z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM 24-hour format."),
  shiftEndTime: z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM 24-hour format."),
  graceMinutes: z.number().int().min(0).max(180).default(15),
  halfDayMinutes: z.number().int().min(60).max(600).default(240),
  fullDayMinutes: z.number().int().min(120).max(900).default(480),
  weeklyOffDays: z.array(z.number().int().min(0).max(6)).max(7).default([0, 6]),
  allowWfh: z.boolean().default(true),
  requireLocationSelection: z.boolean().default(false),
  isActive: z.boolean().default(true)
});

export const upsertHolidaySchema = z.object({
  holidayDate: z.string().refine(isValidIsoCalendarDate, "Enter a valid holiday date."),
  name: nameField("Holiday name", 120),
  holidayType: z.enum(["public", "company", "optional"]).default("public"),
  isMandatory: z.boolean().default(true),
  description: z.string().trim().max(400).optional().nullable()
});

// ============================================================================
// Performance Intelligence
// ============================================================================

const perfDate = (label: string) => z.string().trim().refine(isValidIsoCalendarDate, `Enter a valid ${label}.`);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Must be ${max.toLocaleString("en-IN")} characters or fewer.`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const performancePeriodQuerySchema = z.object({
  periodType: z.enum(["week", "month", "quarter", "custom"]).default("month"),
  anchor: perfDate("period date").optional(),
  customEnd: perfDate("end date").optional()
});

export const setKpiTargetSchema = z
  .object({
    kpiCode: z.string().trim().min(2).max(80).regex(/^[a-z0-9_]+$/, "Invalid KPI code."),
    scope: z.enum(["employee", "role"]),
    userId: uuidSchema.optional().nullable(),
    role: appRoleSchema.optional().nullable(),
    value: z.number({ invalid_type_error: "Target must be a number." }).finite().min(0, "Target cannot be negative.").max(1e12),
    period: z.enum(["daily", "weekly", "monthly"]),
    effectiveFrom: perfDate("effective date"),
    reason: z.string().trim().min(5, "Give a reason of at least 5 characters.").max(500),
    /** Admin-only authorized correction of a target in a completed period. */
    isCorrection: z.boolean().default(false)
  })
  .refine((v) => (v.scope === "employee" ? Boolean(v.userId) : Boolean(v.role)), {
    message: "Choose the employee or role this target applies to.",
    path: ["userId"]
  });
export type SetKpiTargetInput = z.input<typeof setKpiTargetSchema>;

export const updateKpiConfigSchema = z.object({
  kpiCode: z.string().trim().min(2).max(80).regex(/^[a-z0-9_]+$/),
  weight: z.number().min(0).max(100).optional(),
  isActive: z.boolean().optional(),
  reason: z.string().trim().min(5).max(500)
});

export const createImprovementPlanSchema = z
  .object({
    employeeId: uuidSchema,
    kpiCode: z.string().trim().max(80).regex(/^[a-z0-9_]*$/).optional().nullable(),
    improvementArea: z.string().trim().min(3, "Describe the improvement area.").max(200),
    currentPerformance: optionalText(500),
    expectedPerformance: z.string().trim().min(3, "Describe the expected performance.").max(500),
    startDate: perfDate("start date"),
    reviewDate: perfDate("review date"),
    actions: z
      .array(z.object({ title: z.string().trim().min(3, "Each action needs a short title.").max(200), dueDate: perfDate("due date").optional().nullable() }))
      .max(10)
      .default([])
  })
  .refine((v) => v.reviewDate >= v.startDate, { message: "Review date must be on or after the start date.", path: ["reviewDate"] });
export type CreateImprovementPlanInput = z.input<typeof createImprovementPlanSchema>;

export const updateImprovementPlanSchema = z.object({
  status: z.enum(["not_started", "in_progress", "under_review", "completed", "needs_revision"]).optional(),
  progress: z.number().int().min(0).max(100).optional(),
  employeeFeedback: optionalText(2000),
  managerFeedback: optionalText(2000),
  reviewDate: perfDate("review date").optional()
});

export const addImprovementActionSchema = z.object({
  title: z.string().trim().min(3, "Give the action a short title.").max(200),
  dueDate: perfDate("due date").optional().nullable()
});

export const createPerformanceFeedbackSchema = z
  .object({
    employeeId: uuidSchema,
    planId: uuidSchema.optional().nullable(),
    strengths: optionalText(2000),
    improvementArea: optionalText(2000),
    supportingEvidence: optionalText(2000),
    expectedOutcome: optionalText(2000),
    agreedAction: optionalText(2000),
    reviewDate: perfDate("review date").optional().nullable()
  })
  .refine((v) => Boolean(v.strengths || v.improvementArea || v.agreedAction), {
    message: "Add strengths, an improvement area or an agreed action.",
    path: ["strengths"]
  });

export const respondPerformanceFeedbackSchema = z.object({
  response: z.string().trim().min(2, "Write a short response.").max(2000)
});

export const reportPerformanceBlockerSchema = z.object({
  kpiCode: z.string().trim().max(80).regex(/^[a-z0-9_]*$/).optional().nullable(),
  blockerType: z.enum([
    "waiting_for_client",
    "pending_manager_approval",
    "missing_requirements",
    "technical_issue",
    "delayed_internal_handover",
    "unavailable_resources",
    "other"
  ]),
  description: z.string().trim().min(5, "Describe the blocker in a few words.").max(1000)
});

export const reviewPerformanceBlockerSchema = z.object({
  status: z.enum(["verified", "resolved", "dismissed"])
});

export const submitWorkForReviewSchema = z.object({
  expectedSubmissionVersion: z.number().int().min(0),
  note: z.string().trim().max(4000, "Note must be 4,000 characters or fewer.").optional().nullable(),
  attachmentIds: z.array(uuidSchema).max(20).optional()
});
export type SubmitWorkForReviewInput = z.infer<typeof submitWorkForReviewSchema>;

export const workReviewDecisionSchema = z
  .object({
    version: z.number().int().min(1),
    decision: z.enum(["approved", "changes_requested", "rejected"]),
    feedback: z.string().trim().max(4000, "Feedback must be 4,000 characters or fewer.").optional().nullable(),
    rating: z.number().int().min(1).max(5).optional().nullable(),
    revisionDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date.").optional().nullable()
  })
  .refine((v) => v.decision === "approved" || (v.feedback ?? "").trim().length >= 10, {
    message: "Explain what needs to change (at least 10 characters).",
    path: ["feedback"]
  });
export type WorkReviewDecisionInput = z.infer<typeof workReviewDecisionSchema>;
