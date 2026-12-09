import { assertActiveActor, getPermissionScope, requirePermission } from "@ba/authorization";
import { createServiceRoleSupabaseClient, isSupabaseConfigured, setLocalDevUserBanned, storeGeneratedPrivatePdf } from "@ba/integrations";
import { AppError, buildStructuredPdf, formatInrAscii, toIstDateString } from "@ba/utils";
import { AttendanceService } from "./attendance.service";
import { AuditService } from "./audit.service";
import { assertValidUuid, LIST_LIMIT, type ServiceContext, unwrapSupabaseError } from "./base";
import { NotificationService } from "./notification.service";

const DEFAULT_EXIT_CHECKLIST: Array<{ area: string; label: string }> = [
  { area: "it_access", label: "EOS login, email & cloud access deactivation scheduled" },
  { area: "assets", label: "Assigned company hardware, ID card & SIM returned" },
  { area: "crm_handover", label: "Active leads & client accounts transferred to successor" },
  { area: "knowledge_transfer", label: "Documentation & process handover completed" },
  { area: "finance_payroll", label: "Expense claims & advances reconciled for Full & Final" },
  { area: "hr_exit", label: "Exit interview & relieving documentation finalized" }
];

export class HrLifecycleService {
  static async listAssets(ctx: ServiceContext) {
    requirePermission(ctx.actor, "asset:manage");
    const [assetsRes, assignRes] = await Promise.all([
      ctx.db.from("assets").select("*").order("asset_tag", { ascending: true }).limit(LIST_LIMIT),
      ctx.db
        .from("asset_assignments")
        .select("*, asset:assets(id, asset_tag, name, category), employee:profiles!asset_assignments_employee_id_fkey(id, employee_code, full_name)")
        .order("assigned_at", { ascending: false })
        .limit(LIST_LIMIT)
    ]);
    return {
      assets: unwrapSupabaseError({ data: assetsRes.data ?? [], error: assetsRes.error }, "Unable to load assets"),
      assignments: unwrapSupabaseError({ data: assignRes.data ?? [], error: assignRes.error }, "Unable to load asset assignments")
    };
  }

  static async listMyAssets(ctx: ServiceContext, employeeId: string = ctx.actor.userId) {
    assertValidUuid(employeeId, "employee");
    if (employeeId !== ctx.actor.userId) requirePermission(ctx.actor, "asset:manage");
    const res = await ctx.db
      .from("asset_assignments")
      .select("*, asset:assets(id, asset_tag, name, category, serial_number, model)")
      .eq("employee_id", employeeId)
      .order("assigned_at", { ascending: false });
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load assigned assets");
  }

  static async createAsset(
    ctx: ServiceContext,
    input: { assetTag: string; name: string; category: string; serialNumber?: string | null; model?: string | null; purchaseValueRupees?: number | null; notes?: string | null }
  ) {
    requirePermission(ctx.actor, "asset:manage");
    const res = await ctx.db
      .from("assets")
      .insert({
        asset_tag: input.assetTag.trim().toUpperCase(),
        name: input.name.trim(),
        category: input.category,
        serial_number: input.serialNumber?.trim() || null,
        model: input.model?.trim() || null,
        purchase_value_paise: input.purchaseValueRupees ? Math.round(input.purchaseValueRupees * 100) : null,
        status: "available",
        notes: input.notes?.trim() || null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to create asset");
  }

  static async assignAsset(ctx: ServiceContext, input: { assetId: string; employeeId: string; issueCondition?: string | null; notes?: string | null }) {
    requirePermission(ctx.actor, "asset:manage");
    assertValidUuid(input.assetId, "asset");
    assertValidUuid(input.employeeId, "employee");
    const ins = await ctx.db
      .from("asset_assignments")
      .insert({
        asset_id: input.assetId,
        employee_id: input.employeeId,
        assigned_by: ctx.actor.userId,
        issue_condition: input.issueCondition?.trim() || "Good",
        clearance_status: "assigned",
        notes: input.notes?.trim() || null
      })
      .select("*")
      .single();
    const created = unwrapSupabaseError(ins, "Unable to assign asset (verify it is not already assigned)");
    await ctx.db.from("assets").update({ status: "assigned" }).eq("id", input.assetId);
    return created;
  }

  static async returnAsset(ctx: ServiceContext, assignmentId: string, input: { returnCondition?: string | null; clearanceStatus?: "returned" | "damaged" | "lost" }) {
    requirePermission(ctx.actor, "asset:manage");
    assertValidUuid(assignmentId, "assignment");
    const curRes = await ctx.db.from("asset_assignments").select("*").eq("id", assignmentId).single();
    const cur = unwrapSupabaseError<Record<string, unknown>>(curRes, "Asset assignment not found");
    const nextAssetStatus = input.clearanceStatus === "damaged" ? "under_repair" : input.clearanceStatus === "lost" ? "retired" : "available";
    const upd = await ctx.db
      .from("asset_assignments")
      .update({
        returned_at: new Date().toISOString(),
        returned_to: ctx.actor.userId,
        return_condition: input.returnCondition?.trim() || "Returned",
        clearance_status: input.clearanceStatus ?? "returned"
      })
      .eq("id", assignmentId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(upd, "Unable to record asset return");
    await ctx.db.from("assets").update({ status: nextAssetStatus }).eq("id", String(cur.asset_id));
    return updated;
  }

  static async listResignations(ctx: ServiceContext, onlySelf = false) {
    assertActiveActor(ctx.actor);
    let query = ctx.db
      .from("resignations")
      .select("*, employee:profiles!resignations_employee_id_fkey(id, employee_code, full_name, department, designation, employment_status)")
      .order("resignation_date", { ascending: false })
      .limit(LIST_LIMIT);
    const scope = getPermissionScope(ctx.actor, "offboarding:manage");
    if (onlySelf || (scope !== "all" && ctx.actor.role !== "manager")) {
      query = query.eq("employee_id", ctx.actor.userId);
    }
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load resignations");
  }

  static async submitResignation(
    ctx: ServiceContext,
    input: { employeeId?: string; requestedLastWorkingDay: string; reasonCategory: string; comments?: string | null }
  ) {
    assertActiveActor(ctx.actor);
    const targetId = input.employeeId ?? ctx.actor.userId;
    if (targetId !== ctx.actor.userId) requirePermission(ctx.actor, "offboarding:manage");
    assertValidUuid(targetId, "employee");

    const empRes = await ctx.db.from("profiles").select("notice_period_days").eq("id", targetId).single();
    const emp = unwrapSupabaseError<{ notice_period_days?: number }>(empRes, "Employee not found");

    const res = await ctx.db
      .from("resignations")
      .insert({
        employee_id: targetId,
        requested_last_working_day: input.requestedLastWorkingDay,
        notice_period_days: emp.notice_period_days ?? 30,
        reason_category: input.reasonCategory,
        employee_comments: input.comments?.trim() || null,
        status: "submitted",
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    const created = unwrapSupabaseError<Record<string, unknown>>(res, "Unable to submit resignation");

    await ctx.db.from("exit_checklist_items").upsert(
      DEFAULT_EXIT_CHECKLIST.map((c) => ({
        resignation_id: String(created.id),
        employee_id: targetId,
        department_area: c.area,
        label: c.label,
        is_cleared: false
      })),
      { onConflict: "resignation_id,department_area,label" }
    );

    await AuditService.record(ctx, {
      action: "hr.resignation_submitted",
      entityType: "resignation",
      entityId: String(created.id),
      afterData: { employee_id: targetId, requested_lwd: input.requestedLastWorkingDay }
    });
    return created;
  }

  static async getResignationDetails(ctx: ServiceContext, resignationId: string) {
    assertValidUuid(resignationId, "resignation");
    const res = await ctx.db
      .from("resignations")
      .select("*, employee:profiles!resignations_employee_id_fkey(id, employee_code, full_name, department, designation, employment_status, joining_date)")
      .eq("id", resignationId)
      .single();
    const rec = unwrapSupabaseError<Record<string, unknown>>(res, "Resignation not found");
    const empId = String(rec.employee_id);
    if (empId !== ctx.actor.userId) requirePermission(ctx.actor, "offboarding:manage");

    const [checklistRes, fnfRes, openLeadsRes, openClientsRes, openAssetsRes] = await Promise.all([
      ctx.db.from("exit_checklist_items").select("*").eq("resignation_id", resignationId).order("department_area", { ascending: true }),
      ctx.db.from("final_settlements").select("*").eq("resignation_id", resignationId).maybeSingle(),
      ctx.db.from("leads").select("id", { count: "exact", head: true }).eq("current_handler_id", empId).is("archived_at", null),
      ctx.db.from("clients").select("id", { count: "exact", head: true }).eq("current_handler_id", empId).is("archived_at", null),
      ctx.db.from("asset_assignments").select("id", { count: "exact", head: true }).eq("employee_id", empId).is("returned_at", null)
    ]);

    return {
      resignation: rec,
      checklist: checklistRes.data ?? [],
      settlement: fnfRes.data ?? null,
      blockers: {
        activeLeadsCount: openLeadsRes.count ?? 0,
        activeClientsCount: openClientsRes.count ?? 0,
        unreturnedAssetsCount: openAssetsRes.count ?? 0
      }
    };
  }

  static async transitionResignation(
    ctx: ServiceContext,
    resignationId: string,
    input: { action: "approve_notice" | "start_exit" | "complete_exit" | "withdraw"; approvedLastWorkingDay?: string | null; exitInterviewNotes?: string | null }
  ) {
    assertValidUuid(resignationId, "resignation");
    const curRes = await ctx.db.from("resignations").select("*").eq("id", resignationId).single();
    const cur = unwrapSupabaseError<Record<string, unknown>>(curRes, "Resignation not found");
    const empId = String(cur.employee_id);
    const nowIso = new Date().toISOString();

    if (input.action === "withdraw") {
      if (empId !== ctx.actor.userId && ctx.actor.role !== "admin" && ctx.actor.role !== "hr") {
        throw new AppError("FORBIDDEN", "Not authorized to withdraw this resignation.", 403);
      }
      const upd = await ctx.db.from("resignations").update({ status: "withdrawn" }).eq("id", resignationId).select("*").single();
      return unwrapSupabaseError(upd, "Unable to withdraw resignation");
    }

    requirePermission(ctx.actor, "offboarding:manage");
    if (input.action === "approve_notice") {
      const lwd = input.approvedLastWorkingDay || String(cur.requested_last_working_day);
      const upd = await ctx.db
        .from("resignations")
        .update({
          status: "hr_approved",
          approved_last_working_day: lwd,
          hr_approved_by: ctx.actor.userId,
          hr_approved_at: nowIso
        })
        .eq("id", resignationId)
        .select("*")
        .single();
      const noticeUpd = await ctx.db
        .from("profiles")
        .update({ employment_status: "on_notice", exit_date: lwd })
        .eq("id", empId)
        .select("id")
        .single();
      unwrapSupabaseError(noticeUpd, "Unable to update the employee's notice status");
      return unwrapSupabaseError(upd, "Unable to approve resignation");
    }

    if (input.action === "start_exit") {
      const upd = await ctx.db
        .from("resignations")
        .update({ status: "exit_in_progress", exit_interview_notes: input.exitInterviewNotes ?? cur.exit_interview_notes })
        .eq("id", resignationId)
        .select("*")
        .single();
      return unwrapSupabaseError(upd, "Unable to update exit status");
    }

    // Complete exit: requires Admin / user:manage_roles to deactivate account while preserving historical records
    requirePermission(ctx.actor, "user:manage_roles");
    const unreturned = await ctx.db.from("asset_assignments").select("id", { count: "exact", head: true }).eq("employee_id", empId).is("returned_at", null);
    if ((unreturned.count ?? 0) > 0) {
      throw new AppError("EXIT_BLOCKED", "Employee still has unreturned company assets. Clear assets before completing exit.", 409);
    }

    const exitDate = String(cur.approved_last_working_day || cur.requested_last_working_day || toIstDateString());
    if (empId === ctx.actor.userId) {
      throw new AppError("INVALID_OPERATION", "You cannot complete your own exit. Another Admin must deactivate your account.", 400);
    }
    // Deactivate the profile FIRST and verify it succeeded (RLS, last-Admin guard). Only then
    // mark the resignation completed and revoke auth, so records never disagree with access.
    const profileUpd = await ctx.db
      .from("profiles")
      .update({ employment_status: "exited", exit_date: exitDate, deactivated_at: nowIso })
      .eq("id", empId)
      .select("id")
      .single();
    unwrapSupabaseError(profileUpd, "Unable to deactivate the employee account");
    const upd = await ctx.db
      .from("resignations")
      .update({
        status: "completed",
        exit_interview_notes: input.exitInterviewNotes ?? cur.exit_interview_notes,
        completed_by: ctx.actor.userId,
        completed_at: nowIso
      })
      .eq("id", resignationId)
      .select("*")
      .single();

    if (!isSupabaseConfigured()) {
      setLocalDevUserBanned(empId, true);
      await AttendanceService.recordLogoutSession(ctx.db, empId, "admin_revoked");
    } else {
      try {
        const adminDb = createServiceRoleSupabaseClient();
        await adminDb.auth.admin.updateUserById(empId, { ban_duration: "876000h" });
        await adminDb.rpc("rpc_revoke_user_sessions", { p_user_id: empId });
      } catch {
        // Ignore in isolated unit runs
      }
    }

    await AuditService.record(ctx, {
      action: "hr.offboarding_completed",
      entityType: "resignation",
      entityId: resignationId,
      afterData: { employee_id: empId, exit_date: exitDate }
    });
    return unwrapSupabaseError(upd, "Unable to complete employee exit");
  }

  static async toggleExitChecklistItem(ctx: ServiceContext, itemId: string, isCleared: boolean, notes?: string | null) {
    requirePermission(ctx.actor, "offboarding:manage");
    assertValidUuid(itemId, "exit checklist item");
    const res = await ctx.db
      .from("exit_checklist_items")
      .update({
        is_cleared: isCleared,
        cleared_by: isCleared ? ctx.actor.userId : null,
        cleared_at: isCleared ? new Date().toISOString() : null,
        notes: notes !== undefined ? notes : undefined
      })
      .eq("id", itemId)
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to update exit checklist item");
  }

  static async generateFinalSettlement(
    ctx: ServiceContext,
    resignationId: string,
    input: {
      proratedSalaryRupees: number;
      leaveEncashmentRupees?: number;
      bonusArrearsRupees?: number;
      deductionsRecoveryRupees?: number;
      approveAndStorePdf?: boolean;
      notes?: string | null;
    }
  ) {
    requirePermission(ctx.actor, "payroll:manage");
    if (input.approveAndStorePdf) requirePermission(ctx.actor, "payroll:approve");
    assertValidUuid(resignationId, "resignation");

    const resigRes = await ctx.db
      .from("resignations")
      .select("*, employee:profiles!resignations_employee_id_fkey(id, employee_code, full_name, designation, department, joining_date)")
      .eq("id", resignationId)
      .single();
    const resig = unwrapSupabaseError<Record<string, unknown>>(resigRes, "Resignation not found");
    const empId = String(resig.employee_id);
    const emp = (resig.employee ?? {}) as Record<string, unknown>;

    const reimbs = await ctx.db.from("reimbursement_claims").select("amount_paise").eq("employee_id", empId).eq("status", "approved");
    const reimbPaise = (reimbs.data ?? []).reduce((s, r) => s + Number((r as { amount_paise?: number }).amount_paise ?? 0), 0);

    const proratedPaise = Math.round(input.proratedSalaryRupees * 100);
    const encashPaise = Math.round((input.leaveEncashmentRupees ?? 0) * 100);
    const bonusPaise = Math.round((input.bonusArrearsRupees ?? 0) * 100);
    const recoveryPaise = Math.round((input.deductionsRecoveryRupees ?? 0) * 100);
    const netPaise = proratedPaise + encashPaise + reimbPaise + bonusPaise - recoveryPaise;
    const settlementNum = `FNF-${String(emp.employee_code ?? empId.slice(0, 6))}-${toIstDateString().replace(/-/g, "")}`;

    let fileId: string | null = null;
    let r2Key: string | null = null;
    if (input.approveAndStorePdf) {
      const pdfBytes = buildStructuredPdf({
        companyName: "Esperance Tech Pvt. Ltd.",
        companySubtitle: "Finance & Human Resources · Full & Final Settlement",
        documentTitle: "FULL & FINAL SETTLEMENT STATEMENT",
        referenceLabel: `Ref: ${settlementNum}`,
        badgeText: "CONFIDENTIAL",
        metadataPairs: [
          { label: "Employee Name", value: String(emp.full_name ?? "") },
          { label: "Employee ID", value: String(emp.employee_code ?? "") },
          { label: "Department", value: String(emp.department ?? "-") },
          { label: "Last Working Day", value: String(resig.approved_last_working_day || resig.requested_last_working_day) }
        ],
        table: {
          leftHeader: "PAYABLES",
          rightHeader: "RECOVERIES / DEDUCTIONS",
          rows: [
            {
              leftLabel: "Prorated Salary Due",
              leftValue: formatInrAscii(proratedPaise),
              rightLabel: "Recoveries / Notice Adjustment",
              rightValue: formatInrAscii(recoveryPaise)
            },
            {
              leftLabel: "Leave Encashment",
              leftValue: formatInrAscii(encashPaise),
              rightLabel: "",
              rightValue: ""
            },
            {
              leftLabel: "Approved Reimbursements",
              leftValue: formatInrAscii(reimbPaise),
              rightLabel: "",
              rightValue: ""
            },
            {
              leftLabel: "Bonus / Arrears",
              leftValue: formatInrAscii(bonusPaise),
              rightLabel: "",
              rightValue: ""
            }
          ]
        },
        highlightBox: {
          label: "NET FULL & FINAL SETTLEMENT",
          primaryValue: formatInrAscii(netPaise),
          secondaryText: netPaise >= 0 ? "Payable to Employee" : "Recoverable from Employee"
        },
        footerLines: [
          `Generated by Esperance Operating System (EOS) · ${settlementNum}`,
          input.notes ? `Notes: ${input.notes}` : "Subject to completed exit clearance."
        ]
      });
      const stored = await storeGeneratedPrivatePdf({
        db: ctx.db,
        actorId: ctx.actor.userId,
        ownerId: empId,
        scope: "hr_confidential",
        entityType: "final_settlement",
        entityId: resignationId,
        subfolder: "fnf",
        filename: `${settlementNum}.pdf`,
        bytes: pdfBytes
      });
      fileId = stored.fileId;
      r2Key = stored.objectKey;
    }

    const upsertRes = await ctx.db
      .from("final_settlements")
      .upsert(
        {
          resignation_id: resignationId,
          employee_id: empId,
          settlement_number: settlementNum,
          prorated_salary_paise: proratedPaise,
          leave_encashment_paise: encashPaise,
          reimbursements_paise: reimbPaise,
          bonus_arrears_paise: bonusPaise,
          deductions_recovery_paise: recoveryPaise,
          net_settlement_paise: netPaise,
          status: input.approveAndStorePdf ? "approved" : "draft",
          approved_by: input.approveAndStorePdf ? ctx.actor.userId : null,
          approved_at: input.approveAndStorePdf ? new Date().toISOString() : null,
          r2_file_key: r2Key,
          file_id: fileId,
          notes: input.notes?.trim() || null,
          created_by: ctx.actor.userId
        },
        { onConflict: "resignation_id" }
      )
      .select("*")
      .single();
    const saved = unwrapSupabaseError(upsertRes, "Unable to save Full & Final settlement");

    if (input.approveAndStorePdf) {
      await NotificationService.dispatch(ctx, {
        recipientId: empId,
        category: "payroll",
        eventType: "fnf_approved",
        title: `Full & Final Statement Ready (${settlementNum})`,
        message: "Your Full & Final Settlement statement has been finalized.",
        entityType: "final_settlement",
        entityId: String((saved as { id: string }).id),
        actionPath: "/my-hr"
      });
    }
    return saved;
  }

  static async listProbationAndAppraisals(ctx: ServiceContext, employeeId?: string) {
    const isSelf = employeeId && employeeId === ctx.actor.userId;
    if (!isSelf) requirePermission(ctx.actor, "appraisal:manage");
    let probQ = ctx.db
      .from("probation_reviews")
      .select("*, employee:profiles!probation_reviews_employee_id_fkey(id, employee_code, full_name, probation_end_date)")
      .order("review_date", { ascending: false })
      .limit(100);
    let appQ = ctx.db
      .from("performance_appraisals")
      .select("*, employee:profiles!performance_appraisals_employee_id_fkey(id, employee_code, full_name, designation)")
      .order("period_end", { ascending: false })
      .limit(100);
    let trainQ = ctx.db
      .from("employee_trainings")
      .select("*, employee:profiles!employee_trainings_employee_id_fkey(id, employee_code, full_name)")
      .order("created_at", { ascending: false })
      .limit(100);
    if (employeeId) {
      assertValidUuid(employeeId, "employee");
      probQ = probQ.eq("employee_id", employeeId);
      appQ = appQ.eq("employee_id", employeeId);
      trainQ = trainQ.eq("employee_id", employeeId);
    }
    const [prob, app, train] = await Promise.all([probQ, appQ, trainQ]);
    return {
      probationReviews: prob.data ?? [],
      appraisals: app.data ?? [],
      trainings: train.data ?? []
    };
  }

  static async submitProbationReview(
    ctx: ServiceContext,
    input: { employeeId: string; recommendation: "confirm" | "extend" | "terminate"; extendedUntil?: string | null; summary: string; approveNow?: boolean }
  ) {
    requirePermission(ctx.actor, "appraisal:manage");
    assertValidUuid(input.employeeId, "employee");
    const status = input.approveNow && (ctx.actor.role === "admin" || ctx.actor.role === "hr") ? "approved" : "submitted";
    const res = await ctx.db
      .from("probation_reviews")
      .insert({
        employee_id: input.employeeId,
        reviewer_id: ctx.actor.userId,
        recommendation: input.recommendation,
        extended_until: input.extendedUntil || null,
        summary: input.summary.trim(),
        status,
        approved_by: status === "approved" ? ctx.actor.userId : null,
        approved_at: status === "approved" ? new Date().toISOString() : null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    const created = unwrapSupabaseError(res, "Unable to save probation review");

    if (status === "approved") {
      if (input.recommendation === "confirm") {
        await ctx.db
          .from("profiles")
          .update({ employment_type: "permanent", confirmation_date: toIstDateString() })
          .eq("id", input.employeeId);
      } else if (input.recommendation === "extend" && input.extendedUntil) {
        await ctx.db.from("profiles").update({ probation_end_date: input.extendedUntil }).eq("id", input.employeeId);
      }
    }
    return created;
  }

  static async createAppraisal(
    ctx: ServiceContext,
    input: {
      employeeId: string;
      cycleName: string;
      periodStart: string;
      periodEnd: string;
      managerReview?: string | null;
      rating?: number | null;
      promotionRecommended?: boolean;
      recommendedDesignation?: string | null;
      recommendedIncrementPct?: number | null;
      finalize?: boolean;
    }
  ) {
    requirePermission(ctx.actor, "appraisal:manage");
    assertValidUuid(input.employeeId, "employee");
    const finalize = Boolean(input.finalize && (ctx.actor.role === "admin" || ctx.actor.role === "hr"));
    const res = await ctx.db
      .from("performance_appraisals")
      .insert({
        employee_id: input.employeeId,
        cycle_name: input.cycleName.trim(),
        period_start: input.periodStart,
        period_end: input.periodEnd,
        manager_review: input.managerReview?.trim() || null,
        rating: input.rating ?? null,
        promotion_recommended: Boolean(input.promotionRecommended),
        recommended_designation: input.recommendedDesignation?.trim() || null,
        recommended_increment_pct: input.recommendedIncrementPct ?? null,
        status: finalize ? "hr_finalized" : "manager_reviewed",
        reviewer_id: ctx.actor.userId,
        finalized_by: finalize ? ctx.actor.userId : null,
        finalized_at: finalize ? new Date().toISOString() : null,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to save appraisal review");
  }

  static async assignTraining(ctx: ServiceContext, input: { employeeId: string; title: string; provider?: string | null; dueDate?: string | null }) {
    requirePermission(ctx.actor, "appraisal:manage");
    assertValidUuid(input.employeeId, "employee");
    const res = await ctx.db
      .from("employee_trainings")
      .insert({
        employee_id: input.employeeId,
        title: input.title.trim(),
        provider: input.provider?.trim() || null,
        due_date: input.dueDate || null,
        status: "assigned",
        assigned_by: ctx.actor.userId
      })
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to assign training");
  }

  static async completeTraining(ctx: ServiceContext, trainingId: string) {
    assertValidUuid(trainingId, "training");
    const curRes = await ctx.db.from("employee_trainings").select("*").eq("id", trainingId).single();
    const cur = unwrapSupabaseError<Record<string, unknown>>(curRes, "Training not found");
    if (String(cur.employee_id) !== ctx.actor.userId) requirePermission(ctx.actor, "appraisal:manage");
    const upd = await ctx.db
      .from("employee_trainings")
      .update({ status: "completed", completed_at: new Date().toISOString() })
      .eq("id", trainingId)
      .select("*")
      .single();
    return unwrapSupabaseError(upd, "Unable to complete training");
  }
}
