export * from "./rate-limit";
export * from "./ref-cache";
export * from "./perf";
export * from "./pdf-generator";
export * from "./qr-matrix";
export * from "./id-card-renderer";
export * from "./crypto-vault";

import crypto from "node:crypto";
import { toZonedTime, formatInTimeZone } from "date-fns-tz";
import { APP_TIMEZONE } from "@ba/config";
import type { RagStatus } from "@ba/types";
import { normalizeAndValidatePhone } from "@ba/validation";

export class AppError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly details?: unknown;

  constructor(code: string, message: string, statusCode = 400, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export function normalizePhone(raw: string | null | undefined): string | null {
  return normalizeAndValidatePhone(raw);
}

export function normalizeEmail(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  if (!normalized || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) return null;
  return normalized;
}

/**
 * Sanitizes user search terms before interpolating inside PostgREST `.or()` filter strings.
 */
export function sanitizePostgrestSearch(raw: string): string {
  return raw
    .trim()
    .replace(/[,()\\*%_]/g, " ")
    .replace(/\s+/g, " ")
    .slice(0, 120)
    .trim();
}

export function buildLeadDuplicateFingerprint(input: {
  companyName: string;
  normalizedPhone: string | null;
  normalizedEmail: string | null;
}): string {
  const company = input.companyName.trim().toLowerCase().replace(/\s+/g, " ");
  const contactKey = input.normalizedEmail || input.normalizedPhone || "";
  return crypto
    .createHash("sha256")
    .update(`lead:${company}|${contactKey}`)
    .digest("hex");
}

export function buildActivityDuplicateFingerprint(input: {
  leadId: string;
  performerId: string;
  activityType: string;
  workAtIso: string;
  externalActivityRef?: string | null;
}): string {
  const canonicalKey = input.externalActivityRef
    ? `ext:${input.externalActivityRef.trim().toLowerCase()}`
    : `act:${input.leadId}|${input.performerId}|${input.activityType}|${new Date(input.workAtIso).toISOString()}`;
  return crypto.createHash("sha256").update(canonicalKey).digest("hex");
}

export function formatInrFromPaise(paise: number | bigint): string {
  const rupees = Number(paise) / 100;
  if (!Number.isFinite(rupees)) return "₹0";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: rupees % 1 === 0 ? 0 : 2
  }).format(rupees);
}

export function toIstDateString(date: Date = new Date()): string {
  return formatInTimeZone(date, APP_TIMEZONE, "yyyy-MM-dd");
}

export function isBeforeDailyDeadlineIst(now: Date = new Date(), deadlineHour = 19): boolean {
  const ist = toZonedTime(now, APP_TIMEZONE);
  return ist.getHours() < deadlineHour;
}

/**
 * Computes actual elapsed and total working days (Mon-Fri, adjusted by calendar overrides)
 * for the current Asia/Kolkata month.
 */
export function getIstMonthlyWorkingDayProgress(
  now: Date = new Date(),
  calendarOverrides: Array<{ calendar_date: string; is_working_day: boolean }> = []
): { elapsedWorkingDays: number; totalWorkingDays: number } {
  const todayStr = toIstDateString(now);
  const [yStr, mStr, dStr] = todayStr.split("-");
  const year = Number(yStr);
  const month = Number(mStr);
  const currentDay = Number(dStr);

  const overrideMap = new Map<string, boolean>();
  for (const row of calendarOverrides) {
    overrideMap.set(row.calendar_date, Boolean(row.is_working_day));
  }

  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  let totalWorkingDays = 0;
  let elapsedWorkingDays = 0;

  for (let day = 1; day <= daysInMonth; day++) {
    const dt = new Date(Date.UTC(year, month - 1, day));
    const dateKey = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const dow = dt.getUTCDay(); // 0 = Sun, 6 = Sat
    const defaultWorking = dow !== 0 && dow !== 6;
    const isWorking = overrideMap.has(dateKey) ? Boolean(overrideMap.get(dateKey)) : defaultWorking;
    if (isWorking) {
      totalWorkingDays += 1;
      if (day <= currentDay) {
        elapsedWorkingDays += 1;
      }
    }
  }

  return { elapsedWorkingDays, totalWorkingDays };
}

/**
 * Computes monthly KPI pacing using the exact Architecture V1.1 formula:
 * expected_to_date = monthly_target * (elapsed_working_days / total_working_days)
 * Scales red and green thresholds by the same ratio.
 */
export function calculateMonthlyPacing(input: {
  actual: number;
  monthlyTarget: number;
  redThreshold: number;
  greenThreshold: number;
  elapsedWorkingDays: number;
  totalWorkingDays: number;
}): {
  expectedToDate: number;
  scaledRedThreshold: number;
  scaledGreenThreshold: number;
  ragStatus: RagStatus;
  attainmentPercent: number;
} {
  if (input.totalWorkingDays <= 0 || input.elapsedWorkingDays <= 0) {
    return {
      expectedToDate: 0,
      scaledRedThreshold: 0,
      scaledGreenThreshold: 0,
      ragStatus: input.actual > 0 ? "green" : "yellow",
      attainmentPercent: 100
    };
  }

  const ratio = Math.min(1, Math.max(0, input.elapsedWorkingDays / input.totalWorkingDays));
  const expectedToDate = Number((input.monthlyTarget * ratio).toFixed(2));
  const scaledRedThreshold = Number((input.redThreshold * ratio).toFixed(2));
  const scaledGreenThreshold = Number((input.greenThreshold * ratio).toFixed(2));

  let ragStatus: RagStatus = "yellow";
  if (input.actual < scaledRedThreshold) {
    ragStatus = "red";
  } else if (input.actual >= scaledGreenThreshold) {
    ragStatus = "green";
  }

  const attainmentPercent =
    expectedToDate > 0 ? Number(((input.actual / expectedToDate) * 100).toFixed(1)) : 100;

  return {
    expectedToDate,
    scaledRedThreshold,
    scaledGreenThreshold,
    ragStatus,
    attainmentPercent
  };
}

/**
 * Prevents spreadsheet formula injection (CSV/Excel CWE-1236) on exports.
 * Any value starting with =, +, -, @, \t, or \r is prefixed with a single quote.
 */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  const escaped = str.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function generateSafeCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const headerLine = headers.map((h) => sanitizeCsvCell(h)).join(",");
  const dataLines = rows.map((row) => row.map((cell) => sanitizeCsvCell(cell)).join(","));
  return [headerLine, ...dataLines].join("\r\n");
}
