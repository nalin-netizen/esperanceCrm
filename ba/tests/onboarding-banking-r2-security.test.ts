import { describe, expect, it } from "vitest";
import {
  createLocalDevSupabaseShim,
  decryptSensitiveValue,
  EmployeeBankingService,
  encryptSensitiveValue,
  FileService,
  HrOnboardingService,
  HRService,
  maskAccountNumber,
  maskPanNumber,
  UserService,
  type ActorContext,
  type AppRole,
  type ServiceContext
} from "@esperance/ba";

function makeCtx(role: AppRole, userId = "22222222-2222-4222-8222-222222222201"): ServiceContext {
  const db = createLocalDevSupabaseShim();
  const actor: ActorContext = {
    userId,
    employeeCode: role === "admin" ? "ESP-E-0001" : "ESP-E-0005",
    email: `${role}.test@esperancetech.local`,
    fullName: `Test ${role}`,
    role,
    teamId: "11111111-1111-4111-8111-111111111101",
    reportingManagerId: null,
    employmentStatus: "active",
    accountStatus: "active",
    mustChangePassword: false
  };
  return { actor, db };
}

describe("Complete Onboarding, Encrypted Banking, Documents & Avatar Security", () => {
  it("encrypts bank account numbers and PAN cleanly with AES-256-GCM and masks by default", async () => {
    const cipher = encryptSensitiveValue("12345678901234");
    expect(cipher.startsWith("v1:")).toBe(true);
    expect(cipher).not.toContain("12345678901234");
    expect(decryptSensitiveValue(cipher)).toBe("12345678901234");
    expect(maskAccountNumber("1234")).toBe("•••• •••• 1234");
    expect(maskPanNumber("ABCDE1234F")).toBe("AB••••4F");
  });

  it("enforces bank confirmation match, IFSC validation, verification, and cross-role/employee access controls", async () => {
    const adminCtx = makeCtx("admin");
    const targetEmpId = "22222222-2222-4222-8222-222222222205";

    await expect(
      EmployeeBankingService.upsertBankAccount(adminCtx, {
        employeeId: targetEmpId,
        accountHolderName: "Kabir Verma",
        bankName: "HDFC Bank",
        accountType: "salary",
        accountNumber: "50100123456789",
        confirmAccountNumber: "50100999999999",
        ifscCode: "HDFC0001234"
      })
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    const saved = await EmployeeBankingService.upsertBankAccount(adminCtx, {
      employeeId: targetEmpId,
      accountHolderName: "Kabir Verma",
      bankName: "HDFC Bank",
      branchName: "Gachibowli",
      accountType: "salary",
      accountNumber: "50100123456789",
      confirmAccountNumber: "50100123456789",
      ifscCode: "HDFC0001234"
    });
    expect(saved.account_number_last4).toBe("6789");
    expect("account_number_encrypted" in saved).toBe(false);

    // Masked by default
    const maskedList = await EmployeeBankingService.listBankAccounts(adminCtx, { employeeId: targetEmpId });
    expect(maskedList[0]?.account_number_masked).toBe("•••• •••• 6789");
    expect(maskedList[0]?.account_number_full).toBeUndefined();

    // Authorized full unmask
    const fullList = await EmployeeBankingService.listBankAccounts(adminCtx, { employeeId: targetEmpId, unmask: true });
    expect(fullList[0]?.account_number_full).toBe("50100123456789");

    // Unauthorized cross-employee access by manager / sdr / sales / ops_manager rejected!
    for (const r of ["manager", "ops_manager", "sdr", "bdm", "sales"] as AppRole[]) {
      const otherCtx = makeCtx(r, "22222222-2222-4222-8222-222222222203");
      await expect(
        EmployeeBankingService.listBankAccounts(otherCtx, { employeeId: targetEmpId })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      await expect(
        EmployeeBankingService.listBankAccounts(otherCtx, { employeeId: targetEmpId, unmask: true })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }

    // Manager / Sales cannot verify or edit banking
    const managerCtx = makeCtx("manager", "22222222-2222-4222-8222-222222222203");
    await expect(
      EmployeeBankingService.verifyBankAccount(managerCtx, String(saved.id), { status: "verified" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // HR can verify
    const hrCtx = makeCtx("hr", "22222222-2222-4222-8222-222222222204");
    const verified = await EmployeeBankingService.verifyBankAccount(hrCtx, String(saved.id), { status: "verified" });
    expect(verified.verification_status).toBe("verified");
  });

  it("enforces avatar-only category isolation and employee document structured R2 keys + version replacement", async () => {
    const adminCtx = makeCtx("admin");
    const targetEmpId = "22222222-2222-4222-8222-222222222205";

    const docUpload = await FileService.requestUploadUrl(adminCtx, {
      scope: "hr_confidential",
      entityType: "employee_document",
      entityId: targetEmpId,
      subCategory: "pan",
      filename: "pan-card.pdf",
      mimeType: "application/pdf",
      sizeBytes: 2048
    });
    expect(docUpload.objectKey).toMatch(new RegExp(`^employees/${targetEmpId}/documents/pan/`));

    // Avatar endpoint MUST reject PAN PDF file ID even for Admin!
    await expect(FileService.requestAvatarUrl(adminCtx, String(docUpload.file.id))).rejects.toMatchObject({
      code: "FORBIDDEN"
    });

    const avatarUpload = await FileService.requestUploadUrl(adminCtx, {
      scope: "hr_confidential",
      entityType: "employee_avatar",
      entityId: targetEmpId,
      filename: "photo.webp",
      mimeType: "image/webp",
      sizeBytes: 4096
    });
    expect(avatarUpload.objectKey).toMatch(new RegExp(`^employees/${targetEmpId}/photos/`));

    const avatarDl = await FileService.requestAvatarUrl(adminCtx, String(avatarUpload.file.id));
    expect(avatarDl.filename).toBe("photo.webp");

    // Register, verify, replace & check reverification reset
    const doc = await HRService.registerEmployeeDocument(adminCtx, {
      employeeId: targetEmpId,
      documentType: "pan",
      categoryCode: "pan",
      title: "PAN Card",
      r2FileKey: docUpload.objectKey,
      fileName: "pan-card.pdf",
      fileSizeBytes: 2048,
      mimeType: "application/pdf",
      fileId: String(docUpload.file.id)
    });
    await HRService.verifyEmployeeDocument(adminCtx, String(doc.id), { status: "verified" });
    const replaced = await HRService.replaceEmployeeDocumentVersion(adminCtx, String(doc.id), {
      r2FileKey: `${docUpload.objectKey}-v2`,
      fileName: "pan-card-v2.pdf",
      fileSizeBytes: 3072,
      mimeType: "application/pdf",
      fileId: String(docUpload.file.id)
    });
    expect(replaced.version_number).toBe(2);
    expect(replaced.verification_status).toBe("pending");
  });

  it("supports full onboarding draft persistence, education/experience CRUD, draft documents & draft cleanup", async () => {
    const hrCtx = makeCtx("hr", "22222222-2222-4222-8222-222222222204");
    const draft = await HrOnboardingService.saveOnboardingDraft(hrCtx, {
      fullName: "Riya Deshmukh",
      personalEmail: "riya.personal@example.com",
      workEmail: "riya@esperance.test",
      phone: "+919876543210",
      department: "Human Resources",
      designation: "HR Manager",
      joiningDate: "2026-07-01",
      workLocationBase: "Hyderabad HQ",
      currentStep: 2
    });
    const onboardingId = String(draft.id);

    const edu = await HrOnboardingService.addEducation(hrCtx, {
      onboardingId,
      qualification: "Master's",
      degree: "MBA HR",
      institution: "ISB",
      completionYear: 2024
    });
    await HrOnboardingService.updateEducation(hrCtx, String(edu.id), { grade: "3.9 GPA" });

    const exp = await HrOnboardingService.addExperience(hrCtx, {
      onboardingId,
      organizationName: "Acme Corp",
      designation: "HR Generalist",
      startDate: "2024-06-01",
      endDate: "2026-05-31"
    });
    await HrOnboardingService.updateExperience(hrCtx, String(exp.id), { designation: "Senior HR Generalist" });

    // Upload onboarding document BEFORE employee profile activation
    const obDoc = await HRService.registerEmployeeDocument(hrCtx, {
      onboardingId,
      documentType: "aadhaar",
      categoryCode: "identity_proof",
      title: "Masked Identity Proof",
      r2FileKey: `employees/${onboardingId}/documents/identity/test.pdf`,
      fileName: "masked-id.pdf",
      fileSizeBytes: 1024
    });
    expect(obDoc.onboarding_id).toBe(onboardingId);

    const details = await HrOnboardingService.getOnboardingDetails(hrCtx, onboardingId);
    expect(details.education).toHaveLength(1);
    expect(details.experience).toHaveLength(1);
    expect(details.documents).toHaveLength(1);
    expect(details.progress.sections.some((s) => s.key === "education_experience" && s.status === "Completed")).toBe(true);

    // Non-admin HR cannot activate login (requires employee:activate)
    await expect(
      HrOnboardingService.activateEmployeeFromOnboarding(hrCtx, onboardingId, {
        workEmail: "riya@esperance.test",
        role: "hr"
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Delete onboarding draft cleanly removes draft + child rows
    const del = await HrOnboardingService.deleteOnboardingDraft(hrCtx, onboardingId, "Candidate declined offer");
    expect(del.deletedId).toBe(onboardingId);
    await expect(UserService.listEmployees(hrCtx)).resolves.toBeTruthy();
  });

  it("enforces hierarchy validation, directory stats, and full employee deletion flow", async () => {
    const adminCtx = makeCtx("admin");
    const hrCtx = makeCtx("hr", "22222222-2222-4222-8222-222222222204");

    const createdA = await UserService.createEmployee(adminCtx, {
      fullName: "Neha Manager",
      email: "neha.manager@esperance.test",
      role: "manager",
      joiningDate: "2026-10-01",
      employmentStatus: "inactive"
    });

    const createdB = await UserService.createEmployee(adminCtx, {
      fullName: "Arjun Rep",
      email: "arjun.rep@esperance.test",
      role: "sdr",
      joiningDate: "2026-10-02",
      employmentStatus: "active"
    });

    const empAId = String(createdA.profile.id);
    const empBId = String(createdB.profile.id);
    const empBCode = String(createdB.profile.employee_code);

    // Inactive manager cannot receive direct reports
    await expect(
      UserService.updateRoleAndTeam(adminCtx, empBId, {
        reportingManagerId: empAId,
        reason: "Assign inactive manager"
      })
    ).rejects.toMatchObject({ code: "INVALID_MANAGER" });

    // Hierarchy endpoint never leaks private/bank fields
    const hierarchy = await UserService.getOrganizationHierarchy(hrCtx);
    expect(hierarchy.members.some((m) => m.id === empBId)).toBe(true);
    const sample = hierarchy.members.find((m) => m.id === empBId) as Record<string, unknown>;
    expect(sample.account_number_encrypted).toBeUndefined();
    expect(sample.pan_encrypted).toBeUndefined();

    // Non-admin HR cannot permanently delete an employee
    await expect(UserService.inspectEmployeeDeletionEligibility(hrCtx, empBId)).rejects.toMatchObject({
      code: "FORBIDDEN"
    });

    const elig = await UserService.inspectEmployeeDeletionEligibility(adminCtx, empBId);
    expect(elig.eligible).toBe(true);

    // Mismatched employee ID confirmation fails
    await expect(
      UserService.deleteEmployee(adminCtx, empBId, {
        confirmEmployeeCode: "WRONG-CODE",
        reason: "Test deletion"
      })
    ).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });

    // Valid delete removes employee cleanly
    const delRes = await UserService.deleteEmployee(adminCtx, empBId, {
      confirmEmployeeCode: empBCode,
      reason: "Cleanup synthetic test employee"
    });
    expect(delRes.deletedId).toBe(empBId);

    const remaining = await UserService.listEmployees(adminCtx);
    expect(remaining.some((e) => e.id === empBId)).toBe(false);

    const stats = await UserService.getEmployeeDirectoryStats(adminCtx);
    expect(typeof stats.active).toBe("number");
    expect(typeof stats.archived).toBe("number");

    // Deleting an employee with direct reports clears reporting_manager_id rather than blocking permanently
    const activeMgr = await UserService.createEmployee(adminCtx, {
      fullName: "Vikram Lead",
      email: "vikram.lead@esperance.test",
      role: "manager",
      joiningDate: "2026-10-03",
      employmentStatus: "active"
    });
    const subRep = await UserService.createEmployee(adminCtx, {
      fullName: "Meera Sub",
      email: "meera.sub@esperance.test",
      role: "sdr",
      reportingManagerId: String(activeMgr.profile.id),
      joiningDate: "2026-10-04",
      employmentStatus: "active"
    });
    const mgrElig = await UserService.inspectEmployeeDeletionEligibility(adminCtx, String(activeMgr.profile.id));
    expect(mgrElig.eligible).toBe(true);
    expect(mgrElig.unlinkWarnings?.some((w) => w.key === "reports" && w.count === 1)).toBe(true);
    await UserService.deleteEmployee(adminCtx, String(activeMgr.profile.id), {
      confirmEmployeeCode: String(activeMgr.profile.employee_code),
      reason: "Cleanup manager with structural reports"
    });
    const subAfter = await UserService.getEmployeeProfile(adminCtx, String(subRep.profile.id));
    expect(subAfter.reporting_manager_id).toBeNull();
  });
});
