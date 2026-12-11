export const SERVICE_BILLING_MODELS = [
  "one_time",
  "monthly_retainer",
  "annual_retainer",
  "hourly",
  "per_deliverable",
  "milestone",
  "custom_quote"
] as const;
export type ServiceBillingModel = (typeof SERVICE_BILLING_MODELS)[number];

export const SERVICE_BILLING_LABELS: Record<ServiceBillingModel, string> = {
  one_time: "One-time project",
  monthly_retainer: "Monthly retainer",
  annual_retainer: "Annual retainer",
  hourly: "Hourly billing",
  per_deliverable: "Per deliverable",
  milestone: "Milestone-based",
  custom_quote: "Custom quotation"
};

export const LEAD_SERVICE_STATUSES = [
  "interested",
  "requirement_pending",
  "requirement_confirmed",
  "under_discussion",
  "quotation_requested",
  "proposed",
  "accepted",
  "declined"
] as const;
export type LeadServiceStatus = (typeof LEAD_SERVICE_STATUSES)[number];

export const LEAD_SERVICE_STATUS_LABELS: Record<LeadServiceStatus, string> = {
  interested: "Interested",
  requirement_pending: "Requirement pending",
  requirement_confirmed: "Requirement confirmed",
  under_discussion: "Under discussion",
  quotation_requested: "Quotation requested",
  proposed: "Proposed",
  accepted: "Accepted",
  declined: "Declined"
};

export const LEAD_REQUIREMENT_STATUSES = ["not_confirmed", "partially_confirmed", "confirmed"] as const;
export type LeadRequirementStatus = (typeof LEAD_REQUIREMENT_STATUSES)[number];
