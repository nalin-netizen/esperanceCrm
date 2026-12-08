"use server";

import { revalidatePath } from "next/cache";
import { AppError, PerformanceService, appRoleSchema, type AppRole } from "@esperance/ba";
import { requireServiceContext } from "@/lib/supabase/server";
import { runAction } from "@/lib/server-action";

// Authorization is enforced inside PerformanceService (permission matrix +
// reporting hierarchy); these actions only adapt transport and revalidation.

function revalidatePerformance(employeeId?: string) {
  revalidatePath("/my-performance");
  revalidatePath("/performance");
  if (employeeId) revalidatePath(`/performance/${employeeId}`);
}

export async function createImprovementPlanAction(payload: unknown) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await PerformanceService.createImprovementPlan(ctx, payload);
    revalidatePerformance(String((res as Record<string, unknown>).employee_id));
    revalidatePath("/board");
    revalidatePath("/planner");
    return { id: String((res as Record<string, unknown>).id) };
  });
}

export async function updateImprovementPlanAction(planId: string, payload: unknown) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await PerformanceService.updateImprovementPlan(ctx, planId, payload);
    revalidatePerformance(String((res as Record<string, unknown>).employee_id));
    return { id: planId };
  });
}

export async function addImprovementActionAction(planId: string, payload: unknown) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    await PerformanceService.addImprovementAction(ctx, planId, payload);
    revalidatePerformance();
    revalidatePath("/board");
    return { ok: true };
  });
}

export async function createPerformanceFeedbackAction(payload: unknown) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await PerformanceService.createFeedback(ctx, payload);
    revalidatePerformance(String((res as Record<string, unknown>).employee_id));
    return { id: String((res as Record<string, unknown>).id) };
  });
}

export async function respondToFeedbackAction(feedbackId: string, payload: unknown) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    await PerformanceService.respondToFeedback(ctx, feedbackId, payload);
    revalidatePerformance(ctx.actor.userId);
    return { ok: true };
  });
}

export async function reportBlockerAction(payload: unknown) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    await PerformanceService.reportBlocker(ctx, payload);
    revalidatePerformance(ctx.actor.userId);
    return { ok: true };
  });
}

export async function reviewBlockerAction(blockerId: string, payload: unknown) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    await PerformanceService.reviewBlocker(ctx, blockerId, payload);
    revalidatePerformance();
    return { ok: true };
  });
}

// ---------------------------------------------------------------------------
// Admin settings: role-wide targets and KPI weights
// ---------------------------------------------------------------------------

export async function getRoleTargetConfigurationAction(role: AppRole) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const parsed = appRoleSchema.safeParse(role);
    if (!parsed.success) throw new AppError("VALIDATION_ERROR", "Choose a valid role.", 400);
    const config = await PerformanceService.listTargetConfiguration(ctx, { role: parsed.data });
    return { role: config.role, canEditRoleTargets: config.canEditRoleTargets, metrics: config.metrics };
  });
}

export async function setRoleTargetAction(payload: unknown) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    if (!payload || typeof payload !== "object") throw new AppError("VALIDATION_ERROR", "Invalid target.", 400);
    // This entry point only ever writes role-wide targets.
    const res = await PerformanceService.setTarget(ctx, { ...(payload as Record<string, unknown>), scope: "role", userId: null });
    revalidatePerformance();
    revalidatePath("/settings");
    return { id: String((res as Record<string, unknown>).id) };
  });
}

export async function updateKpiConfigAction(payload: unknown) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await PerformanceService.updateKpiConfig(ctx, payload);
    if (!res) throw new AppError("NOT_FOUND", "This KPI has no stored definition to update.", 404);
    revalidatePerformance();
    revalidatePath("/settings");
    return { ok: true };
  });
}

export async function setKpiTargetAction(payload: unknown) {
  return runAction(async () => {
    const ctx = await requireServiceContext();
    const res = await PerformanceService.setTarget(ctx, payload);
    revalidatePerformance((res as Record<string, unknown>).user_id as string | undefined);
    return { id: String((res as Record<string, unknown>).id) };
  });
}
