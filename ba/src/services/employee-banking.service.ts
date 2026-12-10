import { canPerform, requirePermission } from "@ba/authorization";
import { createServiceRoleSupabaseClient, isSupabaseConfigured } from "@ba/integrations";
import {
  AppError,
  decryptSensitiveValue,
  encryptSensitiveValue,
  maskAccountNumber,
  toIstDateString
} from "@ba/utils";
import { isValidIsoCalendarDate, upsertEmployeeBankAccountSchema } from "@ba/validation";
import { AuditService } from "./audit.service";
import { assertValidUuid, type ServiceContext, unwrapSupabaseError } from "./base";

export interface EmployeeBankAccountView {
  id: string;
  employee_id: string | null;
  onboarding_id: string | null;
  account_holder_name: string;
  bank_name: string;
  branch_name: string | null;
  account_type: "savings" | "current" | "salary" | "other";
  account_number_last4: string;
  account_number_masked: string;
  account_number_full?: string | null;
  ifsc_code: string;
  effective_date: string;
  is_primary: boolean;
  is_active: boolean;
  verification_status: "unverified" | "pending" | "verified" | "rejected";
  proof_file_id: string | null;
  proof_document_id: string | null;
  verified_by: string | null;
  verified_at: string | null;
  rejection_reason: string | null;
  deactivated_at: string | null;
  deactivation_reason: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export class EmployeeBankingService {
  private static toBankAccountView(
    row: Record<string, unknown>,
    includeFull = false
  ): EmployeeBankAccountView {
    const last4 = String(row.account_number_last4 ?? "");
    const encrypted = typeof row.account_number_encrypted === "string" ? row.account_number_encrypted : "";
    const view: EmployeeBankAccountView = {
      id: String(row.id),
      employee_id: (row.employee_id as string | null) ?? null,
      onboarding_id: (row.onboarding_id as string | null) ?? null,
      account_holder_name: String(row.account_holder_name),
      bank_name: String(row.bank_name),
      branch_name: (row.branch_name as string | null) ?? null,
      account_type: (row.account_type as EmployeeBankAccountView["account_type"]) ?? "savings",
      account_number_last4: last4,
      account_number_masked: maskAccountNumber(last4),
      ifsc_code: String(row.ifsc_code),
      effective_date: String(row.effective_date),
      is_primary: Boolean(row.is_primary),
      is_active: Boolean(row.is_active),
      verification_status: (row.verification_status as EmployeeBankAccountView["verification_status"]) ?? "unverified",
      proof_file_id: (row.proof_file_id as string | null) ?? null,
      proof_document_id: (row.proof_document_id as string | null) ?? null,
      verified_by: (row.verified_by as string | null) ?? null,
      verified_at: (row.verified_at as string | null) ?? null,
      rejection_reason: (row.rejection_reason as string | null) ?? null,
      deactivated_at: (row.deactivated_at as string | null) ?? null,
      deactivation_reason: (row.deactivation_reason as string | null) ?? null,
      notes: (row.notes as string | null) ?? null,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at)
    };
    if (includeFull) {
      view.account_number_full = decryptSensitiveValue(encrypted);
    }
    return view;
  }

  /**
   * Lists bank accounts with masked account numbers by default (`•••• •••• 1234`).
   * Full decrypted account number is returned ONLY when `unmask: true` AND the actor
   * explicitly passes `bank:read_full`, writing an audit entry.
   * Managers, SDR, BDM, Ops, and Sales cannot view other employees' banking records.
   */
  static async listBankAccounts(
    ctx: ServiceContext,
    input: { employeeId?: string | null; onboardingId?: string | null; includeInactive?: boolean; unmask?: boolean }
  ): Promise<EmployeeBankAccountView[]> {
    const scope = requirePermission(ctx.actor, "bank:read");
    if (input.employeeId) assertValidUuid(input.employeeId, "employee");
    if (input.onboardingId) assertValidUuid(input.onboardingId, "onboarding");
    if (!input.employeeId && !input.onboardingId) {
      throw new AppError("VALIDATION_ERROR", "Employee or onboarding identifier is required.", 400);
    }

    const isSelf = Boolean(input.employeeId && input.employeeId === ctx.actor.userId);
    if (scope !== "all" && !isSelf) {
      throw new AppError("FORBIDDEN", "You are not authorized to access another employee's banking information.", 403);
    }

    if (input.unmask) {
      requirePermission(ctx.actor, "bank:read_full");
    }

    let query = ctx.db
      .from("employee_bank_accounts")
      .select("*")
      .order("is_active", { ascending: false })
      .order("is_primary", { ascending: false })
      .order("effective_date", { ascending: false });

    if (input.employeeId) query = query.eq("employee_id", input.employeeId);
    else if (input.onboardingId) query = query.eq("onboarding_id", input.onboardingId);

    if (!input.includeInactive) {
      query = query.eq("is_active", true);
    }

    const res = await query;
    const rows = unwrapSupabaseError<Array<Record<string, unknown>>>(
      { data: res.data ?? [], error: res.error },
      "Unable to load employee banking records"
    );

    if (input.unmask && rows.length > 0) {
      await AuditService.record(ctx, {
        action: "bank_account.unmasked",
        entityType: "employee_bank_account",
        entityId: input.employeeId ?? input.onboardingId ?? String(rows[0]!.id),
        reason: "Authorized full account view"
      });
    }

    return rows.map((row) => this.toBankAccountView(row, Boolean(input.unmask)));
  }

  /**
   * Creates or replaces an employee/onboarding bank account with AES-256-GCM encryption
   * and keeps masked `employee_private` summary synchronized for Payroll without ever storing plaintext.
   */
  static async upsertBankAccount(ctx: ServiceContext, rawInput: unknown) {
    requirePermission(ctx.actor, "bank:manage");
    const parsed = upsertEmployeeBankAccountSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid bank account details.", 400);
    }
    const input = parsed.data;
    const ifsc = input.ifscCode.toUpperCase();
    const last4 = input.accountNumber.slice(-4);
    const encryptedAccount = encryptSensitiveValue(input.accountNumber);
    const effectiveDate = input.effectiveDate?.trim() || toIstDateString();
    if (!isValidIsoCalendarDate(effectiveDate)) {
      throw new AppError("VALIDATION_ERROR", "Please enter a valid effective date.", 400);
    }

    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;

    if (input.isPrimary) {
      let deactQuery = dbClient
        .from("employee_bank_accounts")
        .update({
          is_primary: false,
          is_active: false,
          deactivated_at: new Date().toISOString(),
          deactivated_by: ctx.actor.userId,
          deactivation_reason: "Superseded by updated primary bank account"
        })
        .eq("is_primary", true)
        .eq("is_active", true);
      if (input.id) deactQuery = deactQuery.neq("id", input.id);
      if (input.employeeId) deactQuery = deactQuery.eq("employee_id", input.employeeId);
      else if (input.onboardingId) deactQuery = deactQuery.eq("onboarding_id", input.onboardingId).is("employee_id", null);
      await deactQuery;
    }

    const recordPayload = {
      employee_id: input.employeeId ?? null,
      onboarding_id: input.onboardingId ?? null,
      account_holder_name: input.accountHolderName.trim(),
      bank_name: input.bankName.trim(),
      branch_name: input.branchName?.trim() || null,
      account_type: input.accountType,
      account_number_last4: last4,
      account_number_encrypted: encryptedAccount,
      ifsc_code: ifsc,
      effective_date: effectiveDate,
      is_primary: input.isPrimary,
      is_active: true,
      verification_status: "pending" as const,
      proof_file_id: input.proofFileId?.trim() || null,
      proof_document_id: input.proofDocumentId?.trim() || null,
      verified_by: null,
      verified_at: null,
      rejection_reason: null,
      notes: input.notes?.trim() || null,
      created_by: ctx.actor.userId
    };

    const res = input.id
      ? await dbClient.from("employee_bank_accounts").update(recordPayload).eq("id", input.id).select("*").single()
      : await dbClient.from("employee_bank_accounts").insert(recordPayload).select("*").single();
    const saved = unwrapSupabaseError<Record<string, unknown>>(res, "Unable to save employee bank account");

    // Synchronize masked summary fields in employee_private cleanly (zero full account plaintext stored)
    if (input.employeeId) {
      await dbClient.from("employee_private").upsert(
        {
          employee_id: input.employeeId,
          account_holder_name: input.accountHolderName.trim(),
          bank_name: input.bankName.trim(),
          bank_branch: input.branchName?.trim() || null,
          bank_account_last4: last4,
          ifsc_code: ifsc,
          bank_verified: false,
          bank_verified_by: null,
          bank_verified_at: null,
          created_by: ctx.actor.userId
        },
        { onConflict: "employee_id" }
      );
    }

    await AuditService.record(ctx, {
      action: input.id ? "bank_account.updated" : "bank_account.added",
      entityType: "employee_bank_account",
      entityId: String(saved.id),
      afterData: {
        employee_id: input.employeeId ?? null,
        onboarding_id: input.onboardingId ?? null,
        bank_name: input.bankName.trim(),
        account_number_last4: last4,
        ifsc_code: ifsc,
        account_type: input.accountType
      }
    });

    return this.toBankAccountView(saved, false);
  }

  static async verifyBankAccount(
    ctx: ServiceContext,
    bankAccountId: string,
    input: { status: "verified" | "rejected"; reason?: string }
  ) {
    requirePermission(ctx.actor, "bank:verify");
    assertValidUuid(bankAccountId, "bank account");
    if (input.status === "rejected" && (!input.reason || input.reason.trim().length < 3)) {
      throw new AppError("VALIDATION_ERROR", "Rejection reason is required (min 3 characters).", 400);
    }

    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const beforeRes = await dbClient.from("employee_bank_accounts").select("*").eq("id", bankAccountId).single();
    const before = unwrapSupabaseError<Record<string, unknown>>(beforeRes, "Bank account not found");

    const nowIso = new Date().toISOString();
    const upd = await dbClient
      .from("employee_bank_accounts")
      .update({
        verification_status: input.status,
        verified_by: ctx.actor.userId,
        verified_at: nowIso,
        rejection_reason: input.status === "rejected" ? input.reason!.trim() : null
      })
      .eq("id", bankAccountId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError<Record<string, unknown>>(upd, "Unable to update bank verification");

    if (before.employee_id) {
      await dbClient
        .from("employee_private")
        .update({
          bank_verified: input.status === "verified",
          bank_verified_by: input.status === "verified" ? ctx.actor.userId : null,
          bank_verified_at: input.status === "verified" ? nowIso : null
        })
        .eq("employee_id", String(before.employee_id));
    }

    await AuditService.record(ctx, {
      action: `bank_account.${input.status}`,
      entityType: "employee_bank_account",
      entityId: bankAccountId,
      reason: input.reason?.trim() || null,
      afterData: { verification_status: input.status }
    });

    return this.toBankAccountView(updated, false);
  }

  static async deactivateBankAccount(ctx: ServiceContext, bankAccountId: string, reason: string) {
    requirePermission(ctx.actor, "bank:manage");
    assertValidUuid(bankAccountId, "bank account");
    if (!reason.trim() || reason.trim().length < 3) {
      throw new AppError("VALIDATION_ERROR", "Deactivation reason is required (min 3 characters).", 400);
    }
    const nowIso = new Date().toISOString();
    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const res = await dbClient
      .from("employee_bank_accounts")
      .update({
        is_active: false,
        is_primary: false,
        deactivated_at: nowIso,
        deactivated_by: ctx.actor.userId,
        deactivation_reason: reason.trim()
      })
      .eq("id", bankAccountId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError<Record<string, unknown>>(res, "Unable to deactivate bank account");

    await AuditService.record(ctx, {
      action: "bank_account.deactivated",
      entityType: "employee_bank_account",
      entityId: bankAccountId,
      reason: reason.trim()
    });
    return this.toBankAccountView(updated, false);
  }

  static async deleteBankAccount(ctx: ServiceContext, bankAccountId: string, reason: string) {
    requirePermission(ctx.actor, "bank:manage");
    assertValidUuid(bankAccountId, "bank account");
    if (!reason.trim() || reason.trim().length < 3) {
      throw new AppError("VALIDATION_ERROR", "Deletion reason is required (min 3 characters).", 400);
    }
    const dbClient = isSupabaseConfigured() ? createServiceRoleSupabaseClient() : ctx.db;
    const beforeRes = await dbClient.from("employee_bank_accounts").select("*").eq("id", bankAccountId).single();
    const before = unwrapSupabaseError<Record<string, unknown>>(beforeRes, "Bank account not found");

    if (before.employee_id) {
      const payrollRes = await dbClient
        .from("payroll_items")
        .select("id", { count: "exact", head: true })
        .eq("employee_id", String(before.employee_id));
      if ((payrollRes.count ?? 0) > 0 && before.is_primary) {
        throw new AppError(
          "DELETE_BLOCKED_PAYROLL",
          "Cannot permanently delete a primary bank account linked to payroll records. Deactivate and supersede it instead.",
          409
        );
      }
    }

    const del = await dbClient.from("employee_bank_accounts").delete().eq("id", bankAccountId);
    if (del.error) {
      throw new AppError("DELETE_FAILED", del.error.message || "Unable to delete bank account.", 500);
    }

    await AuditService.record(ctx, {
      action: "bank_account.deleted",
      entityType: "employee_bank_account",
      entityId: bankAccountId,
      reason: reason.trim(),
      beforeData: {
        bank_name: before.bank_name,
        last4: before.account_number_last4,
        ifsc_code: before.ifsc_code
      }
    });
    return { deletedId: bankAccountId };
  }

  static canActorReadEmployeeBank(ctx: ServiceContext, employeeId: string): boolean {
    if (ctx.actor.userId === employeeId) return canPerform(ctx.actor, "bank:read");
    return canPerform(ctx.actor, "bank:read") && (ctx.actor.role === "admin" || ctx.actor.role === "hr");
  }
}
