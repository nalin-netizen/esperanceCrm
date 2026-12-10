import { describe, expect, it } from "vitest";
import {
  calculateCompensation,
  computeExperienceMonths,
  createLocalDevSupabaseShim,
  FileService,
  formatPaiseAsInr,
  HrOnboardingService,
  proRataLeaveDays,
  rupeesToPaise,
  validateOnboardingPayload,
  type ActorContext,
  type AppRole,
  type OnboardingFormPayload,
  type ServiceContext
} from "@esperance/ba";

function makeCtx(role: AppRole, userId = "22222222-2222-4222-8222-222222222201"): ServiceContext {
  const actor: ActorContext = {
    userId,
    employeeCode: "ESP-E-0001",
    email: `${role}.test@esperancetech.local`,
    fullName: `Test ${role}`,
    role,
    teamId: null,
    reportingManagerId: null,
    employmentStatus: "active",
    accountStatus: "active",
    mustChangePassword: false
  };
  return { actor, db: createLocalDevSupabaseShim() };
}

const TODAY = "2026-12-10";

describe("onboarding form validation (shared by browser and server)", () => {
  it("requires only the first name for a draft and accepts Unicode single names", () => {
    expect(validateOnboardingPayload({}, "draft", TODAY)).toHaveProperty("firstName");
    expect(validateOnboardingPayload({ firstName: "Ajay" }, "draft", TODAY)).toEqual({});
    // No surname, non-Latin script, apostrophe and hyphen are all valid.
    expect(validateOnboardingPayload({ firstName: "अजय" }, "draft", TODAY)).toEqual({});
    expect(validateOnboardingPayload({ firstName: "D'Souza-Rao" }, "draft", TODAY)).toEqual({});
    expect(validateOnboardingPayload({ firstName: "Ajay1" }, "draft", TODAY)).toHaveProperty("firstName");
  });

  it("validates email, phone, dates, PIN, PAN and probation consistency", () => {
    const e = validateOnboardingPayload(
      {
        firstName: "Ajay",
        personalEmail: "not-an-email",
        phone: "12345",
        dateOfBirth: "2030-01-01",
        joiningDate: "2026-02-30",
        currentAddress: { postalCode: "012345", country: "India" },
        panNumber: "ABCD1234F",
        probationEndDate: "2025-01-01"
      },
      "draft",
      TODAY
    );
    expect(Object.keys(e)).toEqual(
      expect.arrayContaining(["personalEmail", "phone", "dateOfBirth", "joiningDate", "currentAddress.postalCode", "panNumber"])
    );
    const minor = validateOnboardingPayload({ firstName: "A", dateOfBirth: "2012-01-01" }, "draft", TODAY);
    expect(minor.dateOfBirth).toMatch(/18/);
    const probation = validateOnboardingPayload({ firstName: "A", joiningDate: "2026-12-15", probationEndDate: "2026-12-01" }, "draft", TODAY);
    expect(probation.probationEndDate).toBeDefined();
  });

  it("final mode enforces mandatory sections but not middle/last name or experience for freshers", () => {
    const e = validateOnboardingPayload({ firstName: "Ajay", experienceType: "fresher" }, "final", TODAY);
    for (const k of ["dateOfBirth", "personalEmail", "workEmail", "phone", "department", "designation", "joiningDate", "emergencyContactName", "currentAddress.line1"]) {
      expect(e).toHaveProperty(k);
    }
    expect(e).not.toHaveProperty("lastName");
    expect(e).not.toHaveProperty("middleName");
    expect(e).not.toHaveProperty("experienceType");
  });
});

describe("salary calculation", () => {
  it("uses paise without floating-point drift", () => {
    expect(rupeesToPaise("0.1")).toBe(10);
    expect(rupeesToPaise("25000.05")).toBe(2_500_005);
    expect(rupeesToPaise("-5")).toBe(0);
    expect(rupeesToPaise("1.234")).toBe(0);
  });

  it("matches the Ajay test structure: gross 50,000; annual CTC differs from annual gross", () => {
    const totals = calculateCompensation([
      { code: "BASIC", name: "Basic", type: "earning", frequency: "monthly", amount: "25000" },
      { code: "HRA", name: "HRA", type: "earning", frequency: "monthly", amount: "10000" },
      { code: "SPECIAL", name: "Special", type: "earning", frequency: "monthly", amount: "12000" },
      { code: "OTHER", name: "Other", type: "earning", frequency: "monthly", amount: "3000" },
      { code: "VAR", name: "Variable", type: "earning", frequency: "annual", amount: "60000" },
      { code: "PT", name: "Professional Tax", type: "deduction", frequency: "monthly", amount: "200" },
      { code: "EPF_EMP", name: "EPF", type: "deduction", frequency: "monthly", amount: "1800" },
      { code: "EPF_ER", name: "Employer EPF", type: "employer_contribution", frequency: "monthly", amount: "1800" },
      { code: "INS", name: "Insurance", type: "employer_contribution", frequency: "annual", amount: "12000" }
    ]);
    expect(totals.monthlyGrossPaise).toBe(5_000_000);
    expect(totals.monthlyDeductionsPaise).toBe(200_000);
    expect(totals.monthlyNetPaise).toBe(4_800_000);
    expect(totals.annualGrossPaise).toBe(5_000_000 * 12 + 6_000_000);
    expect(totals.annualCtcPaise).toBe(totals.annualGrossPaise + 180_000 * 12 + 1_200_000);
    expect(totals.annualCtcPaise).not.toBe(totals.annualGrossPaise);
    expect(formatPaiseAsInr(totals.monthlyGrossPaise)).toBe("₹50,000");
  });
});

describe("experience and leave helpers", () => {
  it("does not double-count overlapping employment periods", () => {
    const months = computeExperienceMonths(
      [
        { start_date: "2020-01-01", end_date: "2021-12-31" },
        { start_date: "2021-06-01", end_date: "2022-12-31" }
      ],
      TODAY
    );
    // Jan 2020 – Dec 2022 with an overlap counted once = 36 full months.
    expect(months).toBe(36);
    expect(computeExperienceMonths([{ start_date: "2018-07-01", end_date: "2021-05-31" }], TODAY)).toBe(35);
  });

  it("pro-rates leave by joining month", () => {
    expect(proRataLeaveDays(12, "2026-07-15")).toBe(6);
    expect(proRataLeaveDays(15, "2026-01-02")).toBe(15);
    expect(proRataLeaveDays(12, null)).toBe(0);
  });
});

describe("single-page onboarding service", () => {
  const base: OnboardingFormPayload = {
    firstName: "Ajay",
    lastName: "QA Test",
    fullName: "Ajay QA Test",
    personalEmail: "ajay.qa.personal@example.com",
    workEmail: "ajay.qa.test@esperance.test",
    phone: "+919000000001",
    department: "Human Resources",
    designation: "HR Manager",
    targetRole: "sdr"
  };

  it("encrypts PAN server-side, never returns it, and ignores browser-sent approval", async () => {
    const hr = makeCtx("hr", "22222222-2222-4222-8222-222222222204");
    const saved = await HrOnboardingService.saveOnboardingForm(hr, {
      payload: {
        ...base,
        panNumber: "ABCDE1234F",
        compensation: {
          effectiveFrom: "2026-12-15",
          status: "approved",
          approvedBy: hr.actor.userId,
          components: [{ code: "BASIC", name: "Basic", type: "earning", frequency: "monthly", amount: "25000" }]
        }
      }
    });
    const draft = saved.draft_payload as Record<string, unknown>;
    expect(draft.panNumber).toBeUndefined();
    expect(draft.panEncrypted).toBeUndefined();
    expect(draft.panMasked).toBe("AB••••4F");
    expect((draft.compensation as Record<string, unknown>).status).toBe("draft");
    expect(JSON.stringify(saved)).not.toContain("ABCDE1234F");

    const details = await HrOnboardingService.getOnboardingDetails(hr, String(saved.id));
    expect(JSON.stringify(details.record)).not.toContain("v1:");
  });

  it("rejects inactive or unknown configuration values and invalid fields on the server", async () => {
    const hr = makeCtx("hr", "22222222-2222-4222-8222-222222222204");
    await expect(HrOnboardingService.saveOnboardingForm(hr, { payload: { ...base, workEmail: "x2@esperance.test", department: "Not A Department" } })).rejects.toMatchObject({
      code: "VALIDATION_ERROR"
    });
    await expect(HrOnboardingService.saveOnboardingForm(hr, { payload: { firstName: "Ajay", phone: "123" } })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(HrOnboardingService.saveOnboardingForm(hr, { payload: { firstName: "Ajay", targetRole: "admin" } })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("only Admin can approve salary; any later change resets approval", async () => {
    const hr = makeCtx("hr", "22222222-2222-4222-8222-222222222204");
    const admin = makeCtx("admin");
    const comp = {
      effectiveFrom: "2026-12-15",
      components: [{ code: "BASIC", name: "Basic", type: "earning" as const, frequency: "monthly" as const, amount: "25000" }]
    };
    const saved = await HrOnboardingService.saveOnboardingForm(hr, { payload: { ...base, workEmail: "ajay.approve@esperance.test", compensation: comp } });
    const id = String(saved.id);
    await expect(HrOnboardingService.approveOnboardingCompensation(hr, id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const approved = await HrOnboardingService.approveOnboardingCompensation(admin, id);
    expect(((approved.draft_payload as Record<string, unknown>).compensation as Record<string, unknown>).status).toBe("approved");

    // Same structure saved again keeps approval; a changed amount resets it.
    const same = await HrOnboardingService.saveOnboardingForm(hr, { id, payload: { ...base, workEmail: "ajay.approve@esperance.test", compensation: comp } });
    expect(((same.draft_payload as Record<string, unknown>).compensation as Record<string, unknown>).status).toBe("approved");
    const changed = await HrOnboardingService.saveOnboardingForm(hr, {
      id,
      payload: { ...base, workEmail: "ajay.approve@esperance.test", compensation: { ...comp, components: [{ ...comp.components[0]!, amount: "26000" }] } }
    });
    expect(((changed.draft_payload as Record<string, unknown>).compensation as Record<string, unknown>).status).toBe("draft");
  });

  it("Complete Onboarding refuses an incomplete draft and lists what is missing", async () => {
    const hr = makeCtx("hr", "22222222-2222-4222-8222-222222222204");
    const saved = await HrOnboardingService.saveOnboardingForm(hr, { payload: { ...base, workEmail: "ajay.incomplete@esperance.test" } });
    const res = await HrOnboardingService.completeOnboarding(hr, String(saved.id), { provisionAccount: false });
    expect(res.completed).toBe(false);
    const sections = new Set((res as { issues: Array<{ section: string }> }).issues.map((i) => i.section));
    for (const s of ["personal", "address", "emergency", "education", "banking", "salary"]) expect(sections.has(s)).toBe(true);
  });

  it("blocks SDR uploads onto another employee's record or an onboarding draft (identifier substitution)", async () => {
    const sdr = makeCtx("sdr", "22222222-2222-4222-8222-222222222209");
    await expect(
      FileService.requestUploadUrl(sdr, {
        scope: "hr_confidential",
        entityType: "employee_document",
        entityId: "22222222-2222-4222-8222-222222222205",
        subCategory: "pan",
        filename: "pan.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1024
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("enforces per-category size limits (photograph 5 MB)", async () => {
    const hr = makeCtx("hr", "22222222-2222-4222-8222-222222222204");
    await expect(
      FileService.requestUploadUrl(hr, {
        scope: "hr_confidential",
        entityType: "employee_document",
        entityId: "22222222-2222-4222-8222-222222222205",
        subCategory: "photograph",
        filename: "photo.jpg",
        mimeType: "image/jpeg",
        sizeBytes: 6 * 1024 * 1024
      })
    ).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
  });
});
