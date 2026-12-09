import { describe, expect, it } from "vitest";
import {
  buildHrOpaqueObjectKey,
  buildIdCardCr80Pdf,
  buildStructuredPdf,
  canPerform,
  computeMonthlyBreakdownFromCtc,
  FileService,
  formatInrAmountInWords,
  generateQrMatrix,
  getPermissionScope,
  HRService,
  IdCardService,
  PayrollService,
  renderIdCardBackSvg,
  renderIdCardFrontSvg,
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

  it("generates scannable QR matrices, CR80 Esperance ID card SVGs, and CR80 PDFs", () => {
    const qr = generateQrMatrix("https://esperancecrm.work-ccb.workers.dev/verify/card/tok_abc12345");
    expect(qr.length).toBe(37);
    expect(qr[0]?.length).toBe(37);

    const payload = {
      brandName: "Esperance",
      companyLegalName: "Esperance Tech Pvt. Ltd.",
      officeAddress: "Sky City Building, 13th Floor, Unit 1306, Office A204, Gachibowli, Hyderabad 500032",
      officialEmail: "hello@theesperance.com",
      website: "theesperance.com",
      authorizedSignatoryName: "Human Resources",
      primaryColor: "#A3E635",
      secondaryColor: "#11130E",
      lightBgColor: "#F5F5F0",
      orientation: "portrait" as const,
      taglineText: "Become the brand buyers think of first.",
      disclaimerText: "Property of Esperance. Wear visibly on premises. Non-transferable.",
      returnInstructions: "IF FOUND, RETURN TO",
      showBloodGroup: true,
      showEmergencyContact: true,
      showDepartment: true,
      showValidThru: true,
      showQr: true,
      showSignatory: true,
      employeeName: "Aarav Sharma",
      employeeCode: "ESP-E-0042",
      designation: "Brand Designer",
      department: "Design",
      baseLocation: "Hyderabad",
      cardNumber: "0042",
      issuedMonthLabel: "12.2026",
      validThruLabel: "12.2028",
      bloodGroup: "B+",
      emergencyPhoneDisplay: "+91 90000 00000",
      photoDataOrUrl: null,
      qrVerifyUrl: "https://esperancecrm.work-ccb.workers.dev/verify/card/tok_abc12345"
    };

    const frontSvg = renderIdCardFrontSvg(payload);
    const backSvg = renderIdCardBackSvg(payload);
    expect(frontSvg).toContain("Aarav");
    expect(frontSvg).toContain("ESP-E-0042");
    expect(frontSvg).toContain("#A3E635");
    expect(backSvg).toContain("Become the brand");
    expect(backSvg).toContain("buyers think of");
    expect(backSvg).toContain("theesperance.com");

    const pdfBytes = buildIdCardCr80Pdf(payload);
    const pdfText = Buffer.from(pdfBytes).toString("latin1");
    expect(pdfText.startsWith("%PDF-1.4\n")).toBe(true);
    expect(pdfText).toContain("ESP-E-0042");
    expect(pdfText.trimEnd().endsWith("%%EOF")).toBe(true);

    // Permission checks for ID Card & Template governance
    expect(getPermissionScope(adminActor, "id_card:manage_templates")).toBe("all");
    expect(getPermissionScope(hrActor, "id_card:generate")).toBe("all");
    expect(getPermissionScope(hrActor, "template:manage")).toBe("all");
    expect(getPermissionScope(sdrActor, "id_card:generate")).toBe("own");
    expect(canPerform(sdrActor, "id_card:revoke")).toBe(false);
    expect(canPerform(sdrActor, "id_card:manage_templates")).toBe(false);
    expect(canPerform(sdrActor, "template:manage")).toBe(false);
  });

  it("blocks cross-employee ID card preview IDOR, avatar leakage, HR overview access, and negative payroll inputs", async () => {
    const mockDb = {
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            single: async () =>
              table === "files"
                ? {
                    data: {
                      id: "00000000-0000-4000-8000-000000000099",
                      bucket_scope: "hr_confidential",
                      r2_object_key: "employees/other/profile/photo.jpg",
                      original_filename: "photo.jpg",
                      owner_id: "00000000-0000-4000-8000-000000000077",
                      entity_type: "employee_avatar",
                      entity_id: "00000000-0000-4000-8000-000000000077"
                    },
                    error: null
                  }
                : table === "payroll_items"
                  ? { data: { id: "00000000-0000-4000-8000-000000000088", period: { status: "calculated" } }, error: null }
                  : { data: null, error: null },
            maybeSingle: async () => ({ data: null, error: null })
          })
        })
      })
    } as any;

    await expect(HRService.getComprehensiveHrOverview({ actor: sdrActor, db: mockDb })).rejects.toMatchObject({
      code: "FORBIDDEN"
    });
    await expect(
      IdCardService.renderLivePreview({ actor: sdrActor, db: mockDb }, { employeeId: "00000000-0000-4000-8000-000000000077" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      FileService.requestDownloadUrl({ actor: sdrActor, db: mockDb }, "00000000-0000-4000-8000-000000000099")
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      PayrollService.updatePayrollItemAdjustment(
        { actor: hrActor, db: mockDb },
        "00000000-0000-4000-8000-000000000088",
        { bonusRupees: -500 }
      )
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});
