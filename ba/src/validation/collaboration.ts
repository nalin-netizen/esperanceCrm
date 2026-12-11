import { z } from "zod";
import { uuidSchema } from "./core";

/** Records that carry CRM/project comments (mirrors entity_comments.entity_type in 0033). */
export const COMMENTABLE_ENTITY_TYPES = ["lead", "client", "deal", "proposal", "project"] as const;
export type CommentableEntityType = (typeof COMMENTABLE_ENTITY_TYPES)[number];

/** Records a reminder can point at (mirrors reminders.related_entity_type in 0033). */
export const REMINDER_ENTITY_TYPES = ["lead", "client", "deal", "proposal", "project", "meeting"] as const;
export type ReminderEntityType = (typeof REMINDER_ENTITY_TYPES)[number];

export const REMINDER_STATUSES = ["pending", "snoozed", "completed", "cancelled"] as const;
export type ReminderStatus = (typeof REMINDER_STATUSES)[number];

export const PROJECT_STATUSES = ["planning", "active", "in_review", "delivered", "completed", "on_hold", "cancelled"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

const isoDateTime = z
  .string()
  .trim()
  .refine((v) => !Number.isNaN(new Date(v).getTime()), "Enter a valid date and time.");

const isoDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a YYYY-MM-DD date.");

const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max.toLocaleString()} characters or fewer.`)
    .optional()
    .nullable();

export const entityRefSchema = z.object({
  entityType: z.enum(COMMENTABLE_ENTITY_TYPES),
  entityId: uuidSchema
});

export const createEntityCommentSchema = entityRefSchema.extend({
  body: z.string().trim().min(1, "Write a comment first.").max(4000, "Comments must be 4,000 characters or fewer."),
  mentionIds: z.array(uuidSchema).max(10, "Mention at most 10 people.").optional()
});

export const editEntityCommentSchema = z.object({
  body: z.string().trim().min(1, "Write a comment first.").max(4000, "Comments must be 4,000 characters or fewer.")
});

export const createReminderSchema = z.object({
  title: z.string().trim().min(2, "Give the reminder a title.").max(200, "Titles must be 200 characters or fewer."),
  notes: optionalText(2000, "Notes"),
  remindAt: isoDateTime,
  relatedEntityType: z.enum(REMINDER_ENTITY_TYPES),
  relatedEntityId: uuidSchema,
  ownerId: uuidSchema.optional().nullable()
});

export const updateReminderSchema = z
  .object({
    title: z.string().trim().min(2, "Give the reminder a title.").max(200, "Titles must be 200 characters or fewer.").optional(),
    notes: optionalText(2000, "Notes"),
    remindAt: isoDateTime.optional(),
    ownerId: uuidSchema.optional()
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: "Nothing to change." });

export const snoozeReminderSchema = z.object({
  minutes: z.number().int().min(5, "Snooze for at least 5 minutes.").max(60 * 24 * 14, "Snooze for at most 14 days.")
});

export const createProjectSchema = z
  .object({
    clientId: uuidSchema,
    dealId: uuidSchema.optional().nullable(),
    managerId: uuidSchema.optional().nullable(),
    teamId: uuidSchema.optional().nullable(),
    name: z.string().trim().min(2, "Project name must be at least 2 characters.").max(200, "Project name must be 200 characters or fewer."),
    scopeSummary: optionalText(5000, "Scope"),
    requirementsSummary: optionalText(5000, "Requirements"),
    deliverablesSummary: optionalText(5000, "Deliverables"),
    startDate: isoDate.optional().nullable(),
    dueDate: isoDate.optional().nullable()
  })
  .refine((v) => !v.startDate || !v.dueDate || v.startDate <= v.dueDate, {
    message: "Due date must be on or after the start date.",
    path: ["dueDate"]
  });

export const updateProjectSchema = z
  .object({
    name: z.string().trim().min(2).max(200).optional(),
    managerId: uuidSchema.optional(),
    teamId: uuidSchema.optional().nullable(),
    scopeSummary: optionalText(5000, "Scope"),
    requirementsSummary: optionalText(5000, "Requirements"),
    deliverablesSummary: optionalText(5000, "Deliverables"),
    startDate: isoDate.optional().nullable(),
    dueDate: isoDate.optional().nullable(),
    deliveryNotes: optionalText(5000, "Delivery notes")
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: "Nothing to change." })
  .refine((v) => !v.startDate || !v.dueDate || v.startDate <= v.dueDate, {
    message: "Due date must be on or after the start date.",
    path: ["dueDate"]
  });

export const projectStatusChangeSchema = z.object({
  status: z.enum(PROJECT_STATUSES),
  note: optionalText(2000, "Note")
});
