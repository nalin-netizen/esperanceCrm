import { z } from "zod";
import { parsePhoneNumberFromString } from "libphonenumber-js";
import {
  appRoleSchema,
  callOutcomeSchema,
  clientStatusSchema,
  leadPrioritySchema,
  leadStatusSchema,
  leadTemperatureSchema,
  leadWorkflowStatusSchema,
  nameField,
  optionalCalendarDateField,
  optionalEmailField,
  optionalWebsiteField,
  strongPasswordField,
  uuidSchema
} from "./core";

export * from "./core";

/**
 * Validates and normalizes Indian (+91 default) or E.164 international phone numbers.
 */
export function normalizeAndValidatePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = parsePhoneNumberFromString(trimmed, "IN");
  if (!parsed || !parsed.isValid()) return null;
  return parsed.number;
}

const optionalPhoneField = z
  .string()
  .trim()
  .max(30, "Phone number is too long.")
  .optional()
  .nullable()
  .refine((val) => !val || Boolean(normalizeAndValidatePhone(val)), {
    message: "Please enter a valid Indian or international phone number."
  });

export const createLeadSchema = z
  .object({
    companyName: nameField("Company name", 200),
    contactName: nameField("Contact name", 160),
    designation: z.string().trim().max(120).optional().nullable(),
    phone: optionalPhoneField,
    alternatePhone: optionalPhoneField,
    email: optionalEmailField,
    website: optionalWebsiteField,
    industry: z.string().trim().max(120).optional().nullable(),
    city: z.string().trim().max(120).optional().nullable(),
    country: z.string().trim().min(2).max(80).default("India"),
    leadSource: z.string().trim().min(1).max(80).default("manual"),
    status: leadStatusSchema.default("cold"),
    temperature: leadTemperatureSchema.optional(),
    workflowStatus: leadWorkflowStatusSchema.optional(),
    priority: leadPrioritySchema.default("medium"),
    interested: z.boolean().default(false),
    nextFollowUpAt: z.string().datetime().optional().nullable(),
    notes: z.string().trim().max(2000).optional().nullable(),
    /** Interested services (validated in LeadServiceRequirementService). Empty = requirements not confirmed. */
    services: z.array(z.record(z.unknown())).max(30).optional(),
    serviceRequirementsStatus: z.enum(["not_confirmed", "partially_confirmed", "confirmed"]).optional()
  })
  .refine((v) => Boolean(v.phone?.trim() || v.email?.trim()), {
    message: "Either a valid phone number or email address is required for a lead.",
    path: ["phone"]
  });

export const updateLeadSchema = z
  .object({
    companyName: nameField("Company name", 200),
    contactName: nameField("Contact name", 160),
    designation: z.string().trim().max(120).optional().nullable(),
    phone: optionalPhoneField,
    alternatePhone: optionalPhoneField,
    email: optionalEmailField,
    website: optionalWebsiteField,
    industry: z.string().trim().max(120).optional().nullable(),
    city: z.string().trim().max(120).optional().nullable(),
    country: z.string().trim().min(2).max(80).default("India"),
    leadSource: z.string().trim().min(1).max(80).default("manual"),
    status: leadStatusSchema.default("cold"),
    temperature: leadTemperatureSchema.optional(),
    workflowStatus: leadWorkflowStatusSchema.optional(),
    priority: leadPrioritySchema.default("medium"),
    interested: z.boolean().default(false),
    nextFollowUpAt: z.string().datetime().optional().nullable(),
    notes: z.string().trim().max(2000).optional().nullable()
  })
  .refine((v) => Boolean(v.phone?.trim() || v.email?.trim()), {
    message: "Either a valid phone number or email address is required for a lead.",
    path: ["phone"]
  });

export const registerProspectSchema = z
  .object({
    existingLeadId: uuidSchema.optional().nullable(),
    companyName: nameField("Company name", 200),
    contactPerson: nameField("Contact person", 160),
    phone: optionalPhoneField,
    email: optionalEmailField,
    website: optionalWebsiteField,
    industry: z.string().trim().max(120).optional().nullable(),
    city: z.string().trim().max(120).optional().nullable(),
    country: z.string().trim().min(2).max(80).default("India"),
    interestedServices: z.array(z.string().trim().min(1)).default([]),
    serviceIds: z.array(uuidSchema).optional(),
    businessObjectives: z.string().trim().max(2000).optional().nullable(),
    scopeSummary: z.string().trim().min(5, "Scope summary must be at least 5 characters.").max(4000),
    budgetPaise: z.number().int().nonnegative().max(1_000_000_000_00).optional().nullable(),
    expectedTimeline: z.string().trim().max(200).optional().nullable(),
    requirementNotes: z.string().trim().max(2000).optional().nullable(),
    leadStatus: leadStatusSchema.default("warm"),
    interested: z.boolean().default(true),
    callOutcome: callOutcomeSchema.default("interested"),
    followUpAt: z.string().datetime().optional().nullable(),
    nextActionNotes: z.string().trim().max(1000).optional().nullable()
  })
  .refine((v) => Boolean(v.existingLeadId || v.phone?.trim() || v.email?.trim()), {
    message: "Provide an existing lead or a valid phone number / work email.",
    path: ["phone"]
  });

export const adminCreateEmployeeSchema = z.object({
  fullName: nameField("Full name", 160),
  employeeCode: z
    .string()
    .trim()
    .max(40)
    .optional()
    .nullable()
    .or(z.literal(""))
    .refine((val) => !val || /^ESP-E-\d{4,}$/i.test(val), {
      message: "Employee ID must follow the format ESP-E-0001."
    }),
  email: z.string().trim().email("Please enter a valid work email address."),
  phone: optionalPhoneField,
  designation: z.string().trim().max(120).optional().nullable(),
  department: z.string().trim().max(120).optional().nullable(),
  role: appRoleSchema,
  teamId: uuidSchema.optional().nullable().or(z.literal("")),
  reportingManagerId: uuidSchema.optional().nullable().or(z.literal("")),
  joiningDate: optionalCalendarDateField,
  employmentStatus: z.enum(["active", "inactive"]).default("active"),
  temporaryPassword: strongPasswordField.optional()
});

export const adminEditEmployeeSchema = z.object({
  fullName: nameField("Full name", 160),
  preferredName: z.string().trim().max(120).optional().nullable(),
  phone: optionalPhoneField,
  designation: z.string().trim().max(120).optional().nullable(),
  department: z.string().trim().max(120).optional().nullable(),
  joiningDate: optionalCalendarDateField,
  employmentType: z
    .enum(["permanent", "probation", "contract", "internship", "consultant", "part_time", "temporary"])
    .optional(),
  workLocationBase: z.string().trim().max(120).optional().nullable(),
  workScheduleId: uuidSchema.optional().nullable().or(z.literal("")),
  probationStartDate: optionalCalendarDateField,
  probationEndDate: optionalCalendarDateField,
  confirmationDate: optionalCalendarDateField,
  noticePeriodDays: z.number().int().min(0).max(365).optional(),
  reason: z.string().trim().min(3, "Audit reason is required (min 3 characters).").max(500)
});

export const createCandidateSchema = z.object({
  jobOpeningId: uuidSchema,
  fullName: nameField("Candidate name", 160),
  email: z.string().trim().email("Please enter a valid candidate email address."),
  phone: optionalPhoneField,
  source: z.string().trim().max(80).optional().nullable(),
  resumeFileKey: z.string().trim().max(500).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable()
});

export const upsertEmployeePrivateSchema = z.object({
  salaryCtcPaise: z.number().int().nonnegative().max(1_000_000_000_00).optional().nullable(),
  preferredName: z.string().trim().max(120).optional().nullable(),
  dateOfBirth: optionalCalendarDateField,
  personalEmail: optionalEmailField,
  phone: optionalPhoneField,
  alternatePhone: optionalPhoneField,
  currentAddress: z.string().trim().max(500).optional().nullable(),
  permanentAddress: z.string().trim().max(500).optional().nullable(),
  city: z.string().trim().max(120).optional().nullable(),
  state: z.string().trim().max(120).optional().nullable(),
  postalCode: z
    .string()
    .trim()
    .max(20)
    .optional()
    .nullable()
    .or(z.literal(""))
    .refine((v) => !v || /^[A-Za-z0-9\s-]{4,12}$/.test(v), "Enter a valid postal / PIN code."),
  country: z.string().trim().max(80).optional().nullable(),
  bankName: z.string().trim().max(120).optional().nullable(),
  bankAccountLast4: z
    .string()
    .trim()
    .optional()
    .nullable()
    .or(z.literal(""))
    .refine((v) => !v || /^\d{4}$/.test(v), "Account last 4 digits must be exactly 4 numbers."),
  ifscCode: z
    .string()
    .trim()
    .optional()
    .nullable()
    .or(z.literal(""))
    .refine((v) => !v || /^[A-Z]{4}0[A-Z0-9]{6}$/i.test(v), "Enter a valid 11-character IFSC code."),
  panNumber: z
    .string()
    .trim()
    .optional()
    .nullable()
    .or(z.literal(""))
    .refine((v) => !v || /^[A-Z]{5}\d{4}[A-Z]$/i.test(v), "Enter a valid 10-character PAN number."),
  aadhaarLast4: z
    .string()
    .trim()
    .optional()
    .nullable()
    .or(z.literal(""))
    .refine((v) => !v || /^\d{4}$/.test(v), "Only masked last 4 digits of Aadhaar may be stored."),
  emergencyContactName: z.string().trim().max(160).optional().nullable(),
  emergencyContactRelation: z.string().trim().max(80).optional().nullable(),
  emergencyContactPhone: optionalPhoneField,
  personalAddress: z.string().trim().max(500).optional().nullable()
});

export const upsertEmployeeBankAccountSchema = z
  .object({
    id: uuidSchema.optional().nullable(),
    employeeId: uuidSchema.optional().nullable(),
    onboardingId: uuidSchema.optional().nullable(),
    accountHolderName: nameField("Account holder name", 160),
    bankName: nameField("Bank name", 120),
    branchName: z.string().trim().max(120).optional().nullable(),
    accountType: z.enum(["savings", "current", "salary", "other"]).default("savings"),
    accountNumber: z
      .string()
      .trim()
      .regex(/^\d{6,20}$/, "Bank account number must be 6 to 20 digits."),
    confirmAccountNumber: z.string().trim().min(6, "Confirm bank account number."),
    ifscCode: z
      .string()
      .trim()
      .regex(/^[A-Z]{4}0[A-Z0-9]{6}$/i, "Enter a valid 11-character IFSC code (e.g. HDFC0001234)."),
    effectiveDate: optionalCalendarDateField,
    proofFileId: uuidSchema.optional().nullable().or(z.literal("")),
    proofDocumentId: uuidSchema.optional().nullable().or(z.literal("")),
    isPrimary: z.boolean().default(true),
    notes: z.string().trim().max(500).optional().nullable()
  })
  .refine((v) => v.accountNumber === v.confirmAccountNumber, {
    message: "Account number and confirmation must match exactly.",
    path: ["confirmAccountNumber"]
  })
  .refine((v) => Boolean(v.employeeId || v.onboardingId), {
    message: "Employee or onboarding identifier is required.",
    path: ["employeeId"]
  });

export const updateClientSchema = z.object({
  companyName: nameField("Company name", 200),
  primaryContactName: nameField("Primary contact", 160),
  primaryContactPhone: optionalPhoneField,
  primaryContactEmail: optionalEmailField,
  website: optionalWebsiteField,
  industry: z.string().trim().max(120).optional().nullable(),
  city: z.string().trim().max(120).optional().nullable(),
  country: z.string().trim().min(2).max(80).default("India"),
  priority: leadPrioritySchema.optional(),
  status: clientStatusSchema.optional(),
  gstin: z.string().trim().max(24).optional().nullable(),
  billingAddress: z.string().trim().max(500).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable()
});

export const clientContactSchema = z
  .object({
    fullName: nameField("Contact name", 160),
    designation: z.string().trim().max(120).optional().nullable(),
    email: optionalEmailField,
    phone: optionalPhoneField,
    isPrimary: z.boolean().default(false)
  })
  .refine((v) => Boolean(v.phone?.trim() || v.email?.trim()), {
    message: "Provide a valid phone number or email address for the contact.",
    path: ["phone"]
  });

export const updateCandidateSchema = z.object({
  fullName: nameField("Candidate name", 160),
  email: z.string().trim().email("Please enter a valid candidate email address."),
  phone: optionalPhoneField,
  source: z.string().trim().max(80).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable()
});

export const adminChangeEmailSchema = z.object({
  email: z.string().trim().email("Please enter a valid official work email address."),
  reason: z.string().trim().min(3, "Audit reason is required (min 3 characters).").max(500)
});

export const archiveEmployeeSchema = z.object({
  reason: z.string().trim().min(3, "Audit reason is required to archive an employee.").max(500)
});

export const deleteEmployeeSchema = z.object({
  reason: z.string().trim().min(3, "Audit reason is required to permanently delete an eligible record.").max(500),
  confirmEmployeeCode: z.string().trim().min(3, "Enter the employee ID code to confirm deletion.").max(40)
});

export const createDesignationSchema = z.object({
  name: nameField("Designation name", 120),
  code: z
    .string()
    .trim()
    .min(2, "Code must be at least 2 characters.")
    .max(30)
    .regex(/^[A-Za-z0-9_-]+$/, "Code may only contain letters, numbers, hyphens, and underscores."),
  departmentId: uuidSchema.optional().nullable().or(z.literal("")),
  description: z.string().trim().max(300).optional().nullable()
});

export * from "./onboarding";
export * from "./collaboration";
