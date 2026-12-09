import { describe, expect, it } from "vitest";
import {
  buildHrOpaqueObjectKey,
  buildStructuredPdf,
  canPerform,
  computeMonthlyBreakdownFromCtc,
  formatInrAmountInWords,
  getPermissionScope,
  type ActorContext
} from "../src";

const adminActor: ActorContext = {
  userId: "00000000-0000-4000-8000-000000000001",
  email: "admin@esperance.test",
  fullName: "Admin User",
  role: "admin",
  teamId: null,
  reportingManagerId: null,
  employmentStatus: "active",
  mustChangePassword: false
};

const hrActor: ActorContext = {
  ...adminActor,
  userId: "00000000-0000-4000-8000-000000000002",
  email: "hr@esperance.test",
  role: "hr"
};

const sdrActor: ActorContext = {
  ...adminActor,
  userId: "00000000-0000-4000-8000-000000000003",
  email: "sdr@esperance.test",
  role: "sdr"
};

describe("HRMS Payroll, PDF, Permissions & R2 Key Safety", () => {
  it("computes exact integer-paise CTC breakdown without rounding drift", () => {
    const annualCtcPaise = 12_00_000 * 100; // ₹12,00,000/yr = ₹1,00,000/mo
    const breakdown = computeMonthlyBreakdownFromCtc(annualCtcPaise, [
      { code: "BASIC", name: "Basic Pay", type: "earning", mode: "percent_of_ctc", value: 40 },
      { code: "HRA", name: "House Rent Allowance", type: "earning", mode: "percent_of_basic", value: 50 },
      { code: "SPECIAL", name: "Special Allowance", type: "earning", mode: "balancing", value: 0 }
    ]);

    expect(breakdown.find((b) => b.code === "BASIC")?.monthlyPaise).toBe(40_000 * 100);
    expect(breakdown.find((b) => b.code === "HRA")?.monthlyPaise).toBe(20_000 * 100);
    expect(breakdown.find((b) => b.code === "SPECIAL")?.monthlyPaise).toBe(40_000 * 100);
    expect(breakdown.reduce((sum, b) => sum + b.monthlyPaise, 0)).toBe(100_000 * 100);
  });

  it("generates a valid %PDF-1.4 payslip/letter buffer without external heavy deps", () => {
    const bytes = buildStructuredPdf({
      companyName: "Esperance Tech Pvt. Ltd.",
      companySubtitle: "Payroll Division",
      documentTitle: "PAYSLIP - 2026-12",
      referenceLabel: "Slip No: PS-202612-ESP-E-0001",
      badgeText: "CONFIDENTIAL",
      metadataPairs: [
        { label: "Employee Name", value: "Test Employee" },
        { label: "Employee ID", value: "ESP-E-0001" }
      ],
      table: {
        leftHeader: "EARNINGS",
        rightHeader: "DEDUCTIONS",
        rows: [
          { leftLabel: "Basic Pay", leftValue: "INR 40,000.00", rightLabel: "TDS", rightValue: "INR 0.00" }
        ]
      },
      highlightBox: {
        label: "NET PAYABLE AMOUNT",
        primaryValue: "INR 40,000.00",
        secondaryText: "2026-12-01 to 2026-12-31"
      },
      footerLines: ["System-generated digital payslip."]
    });

    const text = Buffer.from(bytes).toString("latin1");
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(text).toContain("PS-202612-ESP-E-0001");
    expect(text).toContain("INR 40,000.00");
    expect(formatInrAmountInWords(40_000 * 100)).toBe("INR Forty Thousand Only");
    expect(formatInrAmountInWords(1_25_000 * 100)).toBe("INR One Lakh Twenty Five Thousand Only");
  });

  it("enforces strict HR vs Admin vs Employee permission boundaries", () => {
    expect(canPerform(adminActor, "employee:activate")).toBe(true);
    expect(canPerform(adminActor, "payroll:approve")).toBe(true);
    expect(canPerform(adminActor, "payroll:publish")).toBe(true);

    expect(canPerform(hrActor, "onboarding:manage")).toBe(true);
    expect(canPerform(hrActor, "payroll:manage")).toBe(true);
    // HR cannot bypass Admin approval/activation by default unless Admin overrides
    expect(canPerform(hrActor, "employee:activate")).toBe(false);
    expect(canPerform(hrActor, "payroll:approve")).toBe(false);

    // Employee self-service access strictly scoped to "own"
    expect(getPermissionScope(sdrActor, "payslip:read")).toBe("own");
    expect(getPermissionScope(sdrActor, "hr_letter:read")).toBe("own");
    expect(canPerform(sdrActor, "payroll:read")).toBe(false);
    expect(canPerform(sdrActor, "salary:read")).toBe(false);
  });

  it("constructs opaque HR R2 object keys without sensitive filenames", () => {
    const key = buildHrOpaqueObjectKey({
      folder: "employees",
      ownerId: "00000000-0000-4000-8000-000000000001",
      subfolder: "documents",
      filename: "aadhaar_123456789012_secret.pdf"
    });
    expect(key.startsWith("employees/00000000-0000-4000-8000-000000000001/documents/")).toBe(true);
    expect(key.endsWith(".pdf")).toBe(true);
    expect(key).not.toContain("123456789012");
    expect(key).not.toContain("secret");
  });
});
