import * as XLSX from "xlsx";
import Papa from "papaparse";
import type { ActivityType, CallOutcome, LeadStatus } from "@ba/types";
import {
  AppError,
  buildActivityDuplicateFingerprint,
  buildLeadDuplicateFingerprint,
  normalizeEmail,
  normalizePhone
} from "@ba/utils";
import { normalizeAndValidateWebsite } from "@ba/validation";

export interface ParsedSpreadsheet {
  headers: string[];
  rows: Array<Record<string, string>>;
}

const FORBIDDEN_HEADER_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function sanitizeSpreadsheetRow(rawRow: Record<string, unknown>): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, val] of Object.entries(rawRow)) {
    const trimmedKey = key.trim();
    if (!trimmedKey || FORBIDDEN_HEADER_KEYS.has(trimmedKey)) continue;
    clean[trimmedKey] = val === null || val === undefined ? "" : String(val).trim();
  }
  return clean;
}

export function parseSpreadsheetBuffer(
  buffer: Buffer,
  filename: string
): ParsedSpreadsheet {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".csv")) {
    const text = buffer.toString("utf-8").replace(/^\uFEFF/, "");
    const parsed = Papa.parse<Record<string, unknown>>(text, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim()
    });
    if (parsed.errors.length > 0 && parsed.data.length === 0) {
      throw new AppError("CSV_PARSE_ERROR", "Unable to parse CSV spreadsheet.", 400, parsed.errors);
    }
    const headers = (parsed.meta.fields ?? []).filter((h) => h && !FORBIDDEN_HEADER_KEYS.has(h));
    const rows = parsed.data
      .map((row) => sanitizeSpreadsheetRow(row))
      .filter((row) => Object.values(row).some((v) => v.length > 0));
    return { headers, rows };
  }

  if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
    const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      throw new AppError("EMPTY_WORKBOOK", "Spreadsheet contains no worksheets.", 400);
    }
    const sheet = workbook.Sheets[firstSheetName]!;
    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: "",
      raw: false
    });
    const rows = rawRows
      .map((row) => sanitizeSpreadsheetRow(row))
      .filter((row) => Object.values(row).some((v) => v.length > 0));
    const headers = rows[0] ? Object.keys(rows[0]) : [];
    return { headers, rows };
  }

  throw new AppError("UNSUPPORTED_SPREADSHEET", "Only XLS, XLSX, and CSV files are supported.", 400);
}

export interface LeadImportPreviewRow {
  rowNumber: number;
  status: "valid" | "duplicate" | "failed";
  errors: string[];
  fingerprint: string | null;
  normalized: {
    companyName: string;
    contactName: string;
    phone: string | null;
    normalizedPhone: string | null;
    email: string | null;
    normalizedEmail: string | null;
    designation: string | null;
    industry: string | null;
    website: string | null;
    city: string | null;
    leadSource: string;
    leadStatus: LeadStatus;
    notes: string | null;
    serviceIds?: string[];
  } | null;
}

export function validateAndPreviewLeadRows(input: {
  rows: Array<Record<string, string>>;
  columnMapping: Record<string, string>;
  existingFingerprints: Set<string>;
  activeServices?: Array<{ id: string; code: string; name: string }>;
}): {
  previewRows: LeadImportPreviewRow[];
  counts: { total: number; valid: number; duplicate: number; failed: number };
} {
  const seenInBatch = new Set<string>();
  const previewRows: LeadImportPreviewRow[] = [];
  let valid = 0;
  let duplicate = 0;
  let failed = 0;

  input.rows.forEach((raw, idx) => {
    const rowNumber = idx + 1;
    const pick = (canonicalKey: string): string => {
      const mappedHeader = input.columnMapping[canonicalKey] || canonicalKey;
      return (raw[mappedHeader] ?? "").trim();
    };

    const companyName = pick("company_name");
    const contactName = pick("contact_name");
    const rawPhone = pick("phone");
    const rawEmail = pick("email");
    const nPhone = normalizePhone(rawPhone);
    const nEmail = normalizeEmail(rawEmail);

    const errors: string[] = [];
    if (companyName.length < 2) errors.push("Missing or invalid company name");
    if (contactName.length < 2) errors.push("Missing or invalid contact name");
    if (!nPhone && !nEmail) errors.push("Valid phone or email is required");
    if (rawEmail && !nEmail) errors.push("Invalid email address format");
    if (rawPhone && !nPhone) errors.push("Invalid phone number format");

    const rawWebsite = pick("website");
    const safeWebsite = rawWebsite ? normalizeAndValidateWebsite(rawWebsite) : null;
    if (rawWebsite && !safeWebsite) errors.push("Invalid or unsafe website URL");

    const rawStatus = pick("status").toLowerCase();
    let leadStatus: LeadStatus = "cold";
    if (rawStatus === "hot" || rawStatus === "warm" || rawStatus === "cold") {
      leadStatus = rawStatus;
    } else if (rawStatus) {
      errors.push(`Unsupported lead status "${rawStatus}"`);
    }

    const rawServices = pick("interested_services") || pick("services");
    const matchedServiceIds: string[] = [];
    if (rawServices && input.activeServices) {
      const lookup = new Map<string, string>();
      for (const s of input.activeServices) {
        lookup.set(s.code.trim().toLowerCase(), s.id);
        lookup.set(s.name.trim().toLowerCase(), s.id);
      }
      const tokens = rawServices
        .split(/[;,|]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const unmatched: string[] = [];
      for (const tok of tokens) {
        const hit = lookup.get(tok.toLowerCase());
        if (hit) {
          if (!matchedServiceIds.includes(hit)) matchedServiceIds.push(hit);
        } else {
          unmatched.push(tok);
        }
      }
      if (unmatched.length > 0) {
        errors.push(`Unknown or inactive service(s): ${unmatched.join(", ")}`);
      }
    }

    if (errors.length > 0) {
      failed += 1;
      previewRows.push({ rowNumber, status: "failed", errors, fingerprint: null, normalized: null });
      return;
    }

    const fingerprint = buildLeadDuplicateFingerprint({
      companyName,
      normalizedPhone: nPhone,
      normalizedEmail: nEmail
    });

    if (seenInBatch.has(fingerprint) || input.existingFingerprints.has(fingerprint)) {
      duplicate += 1;
      previewRows.push({
        rowNumber,
        status: "duplicate",
        errors: ["Duplicate lead detected in system or batch"],
        fingerprint,
        normalized: null
      });
      return;
    }

    seenInBatch.add(fingerprint);
    valid += 1;
    previewRows.push({
      rowNumber,
      status: "valid",
      errors: [],
      fingerprint,
      normalized: {
        companyName,
        contactName,
        phone: rawPhone || null,
        normalizedPhone: nPhone,
        email: rawEmail || null,
        normalizedEmail: nEmail,
        designation: pick("designation") || null,
        industry: pick("industry") || null,
        website: safeWebsite,
        city: pick("city") || null,
        leadSource: pick("lead_source") || "excel_import",
        leadStatus,
        notes: pick("notes") || null,
        serviceIds: matchedServiceIds
      }
    });
  });

  return {
    previewRows,
    counts: { total: input.rows.length, valid, duplicate, failed }
  };
}

export interface ActivityImportPreviewRow {
  rowNumber: number;
  status: "valid" | "duplicate" | "failed";
  errors: string[];
  fingerprint: string | null;
  normalized: {
    leadReference: string;
    resolvedLeadId: string;
    workAtIso: string;
    activityType: ActivityType;
    callOutcome: CallOutcome | null;
    durationSeconds: number | null;
    followUpAtIso: string | null;
    notes: string | null;
    externalActivityRef: string | null;
  } | null;
}

const VALID_ACTIVITY_TYPES = new Set<ActivityType>([
  "call",
  "email",
  "whatsapp",
  "meeting_scheduled",
  "meeting_held",
  "follow_up"
]);

const VALID_CALL_OUTCOMES = new Set<CallOutcome>([
  "connected",
  "no_answer",
  "callback",
  "interested",
  "not_interested"
]);

export function validateAndPreviewActivityRows(input: {
  rows: Array<Record<string, string>>;
  columnMapping: Record<string, string>;
  performerId: string;
  leadLookupByRef: Map<string, string>;
  existingFingerprints: Set<string>;
}): {
  previewRows: ActivityImportPreviewRow[];
  counts: { total: number; valid: number; duplicate: number; failed: number };
} {
  const seenInBatch = new Set<string>();
  const previewRows: ActivityImportPreviewRow[] = [];
  let valid = 0;
  let duplicate = 0;
  let failed = 0;

  input.rows.forEach((raw, idx) => {
    const rowNumber = idx + 1;
    const pick = (canonicalKey: string): string => {
      const mappedHeader = input.columnMapping[canonicalKey] || canonicalKey;
      return (raw[mappedHeader] ?? "").trim();
    };

    const leadReference = pick("lead_reference");
    const resolvedLeadId =
      input.leadLookupByRef.get(leadReference.toUpperCase()) ||
      input.leadLookupByRef.get(leadReference.toLowerCase()) ||
      "";
    const workDateRaw = pick("work_at");
    const parsedWorkDate = workDateRaw ? new Date(workDateRaw) : new Date(NaN);
    const activityTypeRaw = pick("activity_type").toLowerCase().replace(/\s+/g, "_") as ActivityType;
    const outcomeRaw = pick("outcome").toLowerCase().replace(/\s+/g, "_") as CallOutcome;
    const durationRaw = pick("duration_seconds");
    const followUpRaw = pick("follow_up_at");
    const externalActivityRef = pick("external_activity_ref") || null;

    const errors: string[] = [];
    if (!leadReference) errors.push("Missing lead or client reference");
    else if (!resolvedLeadId) errors.push(`Ambiguous or unauthorized lead/client reference "${leadReference}"`);

    if (Number.isNaN(parsedWorkDate.getTime())) errors.push("Invalid work date/time");
    if (!VALID_ACTIVITY_TYPES.has(activityTypeRaw)) errors.push(`Invalid activity type "${activityTypeRaw}"`);
    if (activityTypeRaw === "call" && !VALID_CALL_OUTCOMES.has(outcomeRaw)) {
      errors.push(`Call activity requires valid outcome (got "${outcomeRaw || "empty"}")`);
    }

    let durationSeconds: number | null = null;
    if (durationRaw) {
      const num = Number(durationRaw);
      if (!Number.isFinite(num) || num < 0) errors.push("Invalid duration_seconds");
      else durationSeconds = Math.round(num);
    }

    let followUpAtIso: string | null = null;
    if (followUpRaw) {
      const fDate = new Date(followUpRaw);
      if (Number.isNaN(fDate.getTime())) errors.push("Invalid follow_up_at date");
      else followUpAtIso = fDate.toISOString();
    }

    if (errors.length > 0) {
      failed += 1;
      previewRows.push({ rowNumber, status: "failed", errors, fingerprint: null, normalized: null });
      return;
    }

    const workAtIso = parsedWorkDate.toISOString();
    const fingerprint = buildActivityDuplicateFingerprint({
      leadId: resolvedLeadId,
      performerId: input.performerId,
      activityType: activityTypeRaw,
      workAtIso,
      externalActivityRef
    });

    if (seenInBatch.has(fingerprint) || input.existingFingerprints.has(fingerprint)) {
      duplicate += 1;
      previewRows.push({
        rowNumber,
        status: "duplicate",
        errors: ["Duplicate activity fingerprint or external_activity_ref"],
        fingerprint,
        normalized: null
      });
      return;
    }

    seenInBatch.add(fingerprint);
    valid += 1;
    previewRows.push({
      rowNumber,
      status: "valid",
      errors: [],
      fingerprint,
      normalized: {
        leadReference,
        resolvedLeadId,
        workAtIso,
        activityType: activityTypeRaw,
        callOutcome: VALID_CALL_OUTCOMES.has(outcomeRaw) ? outcomeRaw : null,
        durationSeconds,
        followUpAtIso,
        notes: pick("notes") || null,
        externalActivityRef
      }
    });
  });

  return {
    previewRows,
    counts: { total: input.rows.length, valid, duplicate, failed }
  };
}
