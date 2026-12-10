/**
 * Shared, pure validation + calculation rules for the single-page HR onboarding form.
 * Used by the server (authoritative) and by the browser (inline errors), so both sides
 * enforce exactly the same rules. No I/O and no Node-only imports in this module.
 */
import { parsePhoneNumberFromString } from "libphonenumber-js";

export type OnboardingValidationMode = "draft" | "final";
export type FieldErrors = Record<string, string>;

export interface OnboardingAddress {
  line1?: string;
  line2?: string;
  city?: string;
  district?: string;
  state?: string;
  postalCode?: string;
  country?: string;
}

export type SalaryComponentType = "earning" | "deduction" | "employer_contribution";
export type SalaryComponentFrequency = "monthly" | "annual";

export interface OnboardingSalaryComponent {
  code: string;
  name: string;
  type: SalaryComponentType;
  frequency: SalaryComponentFrequency;
  /** Rupee amount entered by HR, as a decimal string (max 2 decimals). */
  amount: string;
}

export interface OnboardingCompensationDraft {
  effectiveFrom?: string;
  currency?: string;
  payFrequency?: "monthly";
  components?: OnboardingSalaryComponent[];
  /** Server-controlled. Ignored when sent by the browser. */
  status?: "draft" | "approved";
  approvedBy?: string | null;
  approvedAt?: string | null;
}

export interface OnboardingFormPayload {
  firstName?: string;
  middleName?: string;
  lastName?: string;
  fullName?: string;
  dateOfBirth?: string;
  gender?: string;
  bloodGroup?: string;
  maritalStatus?: string;
  nationality?: string;
  personalEmail?: string;
  workEmail?: string;
  phone?: string;
  alternatePhone?: string;

  department?: string;
  designation?: string;
  teamId?: string;
  reportingManagerId?: string;
  employmentType?: string;
  workLocationBase?: string;
  workArrangement?: string;
  workScheduleId?: string;
  joiningDate?: string;
  probationMonths?: string;
  probationEndDate?: string;
  noticePeriodDays?: string;
  branch?: string;
  targetRole?: string;

  currentAddress?: OnboardingAddress;
  permanentSameAsCurrent?: boolean;
  permanentAddress?: OnboardingAddress;

  emergencyContactName?: string;
  emergencyContactRelation?: string;
  emergencyContactPhone?: string;
  emergencyContactAltPhone?: string;
  emergencyContactAddress?: string;

  experienceType?: "fresher" | "experienced";

  /** Write-only: the server encrypts it and stores only `panMasked`. */
  panNumber?: string;
  panMasked?: string;
  aadhaarLast4?: string;
  uanNumber?: string;
  esicNumber?: string;

  compensation?: OnboardingCompensationDraft;
}

export const EMPLOYMENT_TYPES = ["permanent", "probation", "contract", "internship", "consultant", "part_time", "temporary"] as const;
export const WORK_ARRANGEMENTS = ["onsite", "hybrid", "remote"] as const;
export const GENDERS = ["female", "male", "non_binary", "prefer_not_to_say"] as const;
export const MARITAL_STATUSES = ["single", "married", "divorced", "widowed", "prefer_not_to_say"] as const;
export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;

export const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const INDIAN_PIN_PATTERN = /^[1-9][0-9]{5}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
/** Letters (any script), combining marks, spaces, apostrophes, hyphens and dots. */
const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}' .-]*$/u;
const AMOUNT_PATTERN = /^\d{1,10}(\.\d{1,2})?$/;

const MAX = { name: 80, fullName: 160, email: 254, text: 200, address: 200, notes: 2000 };

const has = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

export function isValidCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function isValidEmail(value: string): boolean {
  return value.length <= MAX.email && EMAIL_PATTERN.test(value.trim());
}

export function isValidPhone(value: string): boolean {
  const parsed = parsePhoneNumberFromString(value.trim(), "IN");
  return Boolean(parsed && parsed.isValid());
}

export function isValidPersonName(value: string, max = MAX.name): boolean {
  const v = value.trim();
  return v.length > 0 && v.length <= max && NAME_PATTERN.test(v);
}

/** Builds the display name from parts without forcing middle or last names. */
export function composeDisplayName(p: Pick<OnboardingFormPayload, "firstName" | "middleName" | "lastName">): string {
  return [p.firstName, p.middleName, p.lastName]
    .map((x) => (typeof x === "string" ? x.trim().replace(/\s+/g, " ") : ""))
    .filter(Boolean)
    .join(" ");
}

export function addMonthsToIsoDate(iso: string, months: number): string | null {
  if (!isValidCalendarDate(iso) || !Number.isInteger(months) || months < 0) return null;
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

function ageOn(dob: string, onIso: string): number {
  const [by, bm, bd] = dob.split("-").map(Number) as [number, number, number];
  const [y, m, d] = onIso.split("-").map(Number) as [number, number, number];
  let age = y - by;
  if (m < bm || (m === bm && d < bd)) age -= 1;
  return age;
}

function validateAddress(prefix: string, a: OnboardingAddress | undefined, required: boolean, errors: FieldErrors) {
  const addr = a ?? {};
  for (const key of ["line1", "line2", "city", "district", "state", "country"] as const) {
    const v = addr[key];
    if (has(v) && v.trim().length > MAX.address) errors[`${prefix}.${key}`] = `Maximum ${MAX.address} characters.`;
  }
  if (required) {
    if (!has(addr.line1)) errors[`${prefix}.line1`] = "Address line 1 is required.";
    if (!has(addr.city)) errors[`${prefix}.city`] = "City is required.";
    if (!has(addr.state)) errors[`${prefix}.state`] = "State is required.";
    if (!has(addr.postalCode)) errors[`${prefix}.postalCode`] = "PIN code is required.";
    if (!has(addr.country)) errors[`${prefix}.country`] = "Country is required.";
  }
  if (has(addr.postalCode)) {
    const isIndia = !has(addr.country) || /^india$/i.test(addr.country.trim());
    const ok = isIndia ? INDIAN_PIN_PATTERN.test(addr.postalCode.trim()) : /^[A-Za-z0-9 -]{3,10}$/.test(addr.postalCode.trim());
    if (!ok) errors[`${prefix}.postalCode`] = isIndia ? "Enter a valid 6-digit PIN code." : "Enter a valid postal code.";
  }
}

/**
 * Validates the onboarding form. `draft` checks only the values that are present;
 * `final` also enforces everything required to complete onboarding.
 */
export function validateOnboardingPayload(
  p: OnboardingFormPayload,
  mode: OnboardingValidationMode,
  today: string = new Date().toISOString().slice(0, 10)
): FieldErrors {
  const e: FieldErrors = {};
  const final = mode === "final";

  // ---- Personal
  if (!has(p.firstName)) e.firstName = "First name is required.";
  else if (!isValidPersonName(p.firstName)) e.firstName = "Use letters, spaces, apostrophes, hyphens or dots (max 80).";
  for (const k of ["middleName", "lastName"] as const) {
    const v = p[k];
    if (has(v) && !isValidPersonName(v)) e[k] = "Use letters, spaces, apostrophes, hyphens or dots (max 80).";
  }
  if (has(p.fullName) && p.fullName.trim().length > MAX.fullName) e.fullName = `Maximum ${MAX.fullName} characters.`;

  if (has(p.dateOfBirth)) {
    if (!isValidCalendarDate(p.dateOfBirth)) e.dateOfBirth = "Enter a valid date.";
    else if (p.dateOfBirth >= today) e.dateOfBirth = "Date of birth must be in the past.";
    else if (ageOn(p.dateOfBirth, today) < 18) e.dateOfBirth = "Employee must be at least 18 years old.";
    else if (ageOn(p.dateOfBirth, today) > 100) e.dateOfBirth = "Check the year of birth.";
  } else if (final) e.dateOfBirth = "Date of birth is required.";

  if (has(p.gender) && !(GENDERS as readonly string[]).includes(p.gender)) e.gender = "Select a listed option.";
  if (has(p.maritalStatus) && !(MARITAL_STATUSES as readonly string[]).includes(p.maritalStatus)) e.maritalStatus = "Select a listed option.";
  if (has(p.bloodGroup) && !(BLOOD_GROUPS as readonly string[]).includes(p.bloodGroup)) e.bloodGroup = "Select a listed blood group.";
  if (has(p.nationality) && p.nationality.trim().length > 60) e.nationality = "Maximum 60 characters.";

  if (has(p.personalEmail)) {
    if (!isValidEmail(p.personalEmail)) e.personalEmail = "Enter a valid email address.";
  } else if (final) e.personalEmail = "Personal email is required.";
  if (has(p.workEmail)) {
    if (!isValidEmail(p.workEmail)) e.workEmail = "Enter a valid email address.";
  } else if (final) e.workEmail = "Official email is required.";
  if (has(p.workEmail) && has(p.personalEmail) && p.workEmail.trim().toLowerCase() === p.personalEmail.trim().toLowerCase()) {
    e.workEmail = "Official email must differ from the personal email.";
  }

  if (has(p.phone)) {
    if (!isValidPhone(p.phone)) e.phone = "Enter a valid mobile number (+91 assumed if no country code).";
  } else if (final) e.phone = "Primary mobile number is required.";
  if (has(p.alternatePhone) && !isValidPhone(p.alternatePhone)) e.alternatePhone = "Enter a valid phone number.";

  // ---- Employment
  if (has(p.employmentType) && !(EMPLOYMENT_TYPES as readonly string[]).includes(p.employmentType)) e.employmentType = "Select a listed employment type.";
  if (has(p.workArrangement) && !(WORK_ARRANGEMENTS as readonly string[]).includes(p.workArrangement)) e.workArrangement = "Select a listed work arrangement.";
  if (final) {
    if (!has(p.department)) e.department = "Department is required.";
    if (!has(p.designation)) e.designation = "Designation is required.";
    if (!has(p.employmentType)) e.employmentType = "Employment type is required.";
    if (!has(p.workLocationBase)) e.workLocationBase = "Work location is required.";
    if (!has(p.targetRole)) e.targetRole = "Role is required.";
  }
  if (has(p.joiningDate)) {
    if (!isValidCalendarDate(p.joiningDate)) e.joiningDate = "Enter a valid date.";
    else if (has(p.dateOfBirth) && isValidCalendarDate(p.dateOfBirth) && ageOn(p.dateOfBirth, p.joiningDate) < 18) {
      e.joiningDate = "Employee must be at least 18 on the joining date.";
    }
  } else if (final) e.joiningDate = "Joining date is required.";

  if (has(p.probationMonths)) {
    const n = Number(p.probationMonths);
    if (!Number.isInteger(n) || n < 0 || n > 24) e.probationMonths = "Probation must be 0–24 whole months.";
  }
  if (has(p.probationEndDate)) {
    if (!isValidCalendarDate(p.probationEndDate)) e.probationEndDate = "Enter a valid date.";
    else if (has(p.joiningDate) && isValidCalendarDate(p.joiningDate) && p.probationEndDate < p.joiningDate) {
      e.probationEndDate = "Probation cannot end before the joining date.";
    }
  }
  if (has(p.noticePeriodDays)) {
    const n = Number(p.noticePeriodDays);
    if (!Number.isInteger(n) || n < 0 || n > 180) e.noticePeriodDays = "Notice period must be 0–180 days.";
  }
  if (has(p.branch) && p.branch.trim().length > MAX.text) e.branch = `Maximum ${MAX.text} characters.`;

  // ---- Address
  validateAddress("currentAddress", p.currentAddress, final, e);
  if (!p.permanentSameAsCurrent) validateAddress("permanentAddress", p.permanentAddress, final, e);

  // ---- Emergency contact
  if (has(p.emergencyContactName)) {
    if (!isValidPersonName(p.emergencyContactName, MAX.fullName)) e.emergencyContactName = "Enter a valid name.";
  } else if (final) e.emergencyContactName = "Emergency contact name is required.";
  if (final && !has(p.emergencyContactRelation)) e.emergencyContactRelation = "Relationship is required.";
  if (has(p.emergencyContactRelation) && p.emergencyContactRelation.trim().length > 60) e.emergencyContactRelation = "Maximum 60 characters.";
  if (has(p.emergencyContactPhone)) {
    if (!isValidPhone(p.emergencyContactPhone)) e.emergencyContactPhone = "Enter a valid phone number.";
    else if (has(p.phone) && p.emergencyContactPhone.replace(/\D/g, "").slice(-10) === p.phone.replace(/\D/g, "").slice(-10)) {
      e.emergencyContactPhone = "Emergency contact must differ from the employee's own number.";
    }
  } else if (final) e.emergencyContactPhone = "Emergency contact phone is required.";
  if (has(p.emergencyContactAltPhone) && !isValidPhone(p.emergencyContactAltPhone)) e.emergencyContactAltPhone = "Enter a valid phone number.";
  if (has(p.emergencyContactAddress) && p.emergencyContactAddress.trim().length > 300) e.emergencyContactAddress = "Maximum 300 characters.";

  // ---- Statutory identifiers
  if (has(p.panNumber) && !PAN_PATTERN.test(p.panNumber.trim().toUpperCase())) e.panNumber = "PAN must look like ABCDE1234F.";
  if (has(p.aadhaarLast4) && !/^\d{4}$/.test(p.aadhaarLast4.trim())) e.aadhaarLast4 = "Enter only the last 4 digits.";
  if (has(p.uanNumber) && !/^\d{12}$/.test(p.uanNumber.trim())) e.uanNumber = "UAN is 12 digits.";
  if (has(p.esicNumber) && !/^\d{10,17}$/.test(p.esicNumber.trim())) e.esicNumber = "ESIC number is 10–17 digits.";

  if (final && p.experienceType !== "fresher" && p.experienceType !== "experienced") {
    e.experienceType = "Select Fresher or Experienced.";
  }

  // ---- Compensation (structure only; approval is checked by the server)
  const comp = p.compensation;
  if (comp) {
    if (has(comp.effectiveFrom) && !isValidCalendarDate(comp.effectiveFrom)) e["compensation.effectiveFrom"] = "Enter a valid date.";
    const codes = new Set<string>();
    (comp.components ?? []).forEach((c, i) => {
      const k = `compensation.components.${i}`;
      if (!has(c.name) || c.name.trim().length > 80) e[`${k}.name`] = "Component name is required (max 80).";
      if (!["earning", "deduction", "employer_contribution"].includes(c.type)) e[`${k}.type`] = "Invalid component type.";
      if (!["monthly", "annual"].includes(c.frequency)) e[`${k}.frequency`] = "Invalid frequency.";
      if (!has(c.amount) || !AMOUNT_PATTERN.test(c.amount.trim())) e[`${k}.amount`] = "Enter a non-negative amount (max 2 decimals).";
      const code = (c.code || c.name || "").trim().toUpperCase();
      if (codes.has(code)) e[`${k}.name`] = "Duplicate salary component.";
      codes.add(code);
    });
  }
  if (final) {
    if (!comp || !has(comp.effectiveFrom)) e["compensation.effectiveFrom"] = "Compensation effective date is required.";
    const totals = calculateCompensation(comp?.components ?? []);
    if (totals.monthlyGrossPaise <= 0) e["compensation.components"] = "Add at least one earning component.";
    if (totals.monthlyNetPaise < 0) e["compensation.components"] = "Deductions exceed gross salary.";
  }

  return e;
}

/** Converts a rupee decimal string into integer paise without floating-point drift. */
export function rupeesToPaise(amount: string | number | null | undefined): number {
  const raw = typeof amount === "number" ? amount.toFixed(2) : String(amount ?? "").trim();
  if (!AMOUNT_PATTERN.test(raw)) return 0;
  const [whole, frac = ""] = raw.split(".");
  return Number(whole) * 100 + Number((frac + "00").slice(0, 2));
}

export function formatPaiseAsInr(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const p = abs % 100;
  const grouped = rupees.toLocaleString("en-IN");
  return `${sign}₹${grouped}${p ? `.${String(p).padStart(2, "0")}` : ""}`;
}

export interface CompensationTotals {
  monthlyGrossPaise: number;
  monthlyDeductionsPaise: number;
  monthlyNetPaise: number;
  monthlyEmployerContributionPaise: number;
  annualFixedEarningsPaise: number;
  annualVariableEarningsPaise: number;
  annualGrossPaise: number;
  annualEmployerContributionPaise: number;
  annualCtcPaise: number;
}

/**
 * Monthly gross = monthly earnings; net = gross − monthly employee deductions;
 * annual gross = 12 × monthly earnings + annual earnings; annual CTC = annual gross +
 * annual employer contributions. Annual components never enter the monthly figures.
 */
export function calculateCompensation(components: OnboardingSalaryComponent[]): CompensationTotals {
  let mEarn = 0, aEarn = 0, mDed = 0, mEmp = 0, aEmp = 0;
  for (const c of components) {
    const paise = rupeesToPaise(c.amount);
    const annual = c.frequency === "annual";
    if (c.type === "earning") {
      if (annual) aEarn += paise;
      else mEarn += paise;
    } else if (c.type === "deduction") {
      // Annual deductions (e.g. yearly TDS true-up) are not part of the monthly estimate.
      if (!annual) mDed += paise;
    } else if (c.type === "employer_contribution") {
      if (annual) aEmp += paise;
      else mEmp += paise;
    }
  }
  const annualFixed = mEarn * 12;
  const annualGross = annualFixed + aEarn;
  const annualEmployer = mEmp * 12 + aEmp;
  return {
    monthlyGrossPaise: mEarn,
    monthlyDeductionsPaise: mDed,
    monthlyNetPaise: mEarn - mDed,
    monthlyEmployerContributionPaise: mEmp,
    annualFixedEarningsPaise: annualFixed,
    annualVariableEarningsPaise: aEarn,
    annualGrossPaise: annualGross,
    annualEmployerContributionPaise: annualEmployer,
    annualCtcPaise: annualGross + annualEmployer
  };
}

/** Total experience in whole months, merging overlapping periods so nothing is double-counted. */
export function computeExperienceMonths(
  periods: Array<{ start_date?: string | null; end_date?: string | null }>,
  today: string = new Date().toISOString().slice(0, 10)
): number {
  const ranges = periods
    .filter((p) => p.start_date && isValidCalendarDate(String(p.start_date)))
    .map((p) => {
      const s = Date.parse(`${p.start_date}T00:00:00Z`);
      const endIso = p.end_date && isValidCalendarDate(String(p.end_date)) ? String(p.end_date) : today;
      // End dates are inclusive (a role ending 31 May covers that whole day).
      return [s, Date.parse(`${endIso}T00:00:00Z`) + 86_400_000] as [number, number];
    })
    .filter(([s, en]) => en >= s)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let cur: [number, number] | null = null;
  for (const r of ranges) {
    if (!cur) cur = [r[0], r[1]];
    else if (r[0] <= cur[1]) cur[1] = Math.max(cur[1], r[1]);
    else { total += cur[1] - cur[0]; cur = [r[0], r[1]]; }
  }
  if (cur) total += cur[1] - cur[0];
  return Math.floor(total / (1000 * 60 * 60 * 24 * 30.4375));
}

/** Pro-rata leave entitlement for the joining year, rounded down to the nearest half day. */
export function proRataLeaveDays(annualQuotaDays: number, joiningDate: string | undefined | null): number {
  if (!joiningDate || !isValidCalendarDate(joiningDate) || !(annualQuotaDays > 0)) return 0;
  const month = Number(joiningDate.slice(5, 7));
  const remainingMonths = 12 - month + 1;
  return Math.floor(((annualQuotaDays * remainingMonths) / 12) * 2) / 2;
}

/** Keys the browser may never set directly inside `draft_payload`. */
export const SERVER_CONTROLLED_DRAFT_KEYS = ["panEncrypted", "panMasked", "bankAccountNumber", "photoFileId"] as const;
