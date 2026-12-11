"use server";

import { revalidatePath } from "next/cache";
import { FeatureControlService, type FeatureChangeInput } from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { revalidateDashboards, runAction } from "@/lib/server-action";

const PAGE = "/admin/feature-control";

function revalidateAll() {
  revalidatePath(PAGE);
  revalidatePath("/admin/employee-access");
  revalidatePath("/", "layout");
  revalidateDashboards();
}

export async function previewFeatureChangeAction(input: FeatureChangeInput) {
  return runAction(async () => {
    const ctx = await requirePageAccess(PAGE);
    return FeatureControlService.preview(ctx, input);
  });
}

export async function applyFeatureChangeAction(input: FeatureChangeInput) {
  return runAction(async () => {
    const ctx = await requirePageAccess(PAGE);
    const result = await FeatureControlService.apply(ctx, input);
    revalidateAll();
    return result;
  });
}

export async function restoreFeatureChangeAction(historyId: number, reason: string) {
  return runAction(async () => {
    const ctx = await requirePageAccess(PAGE);
    const result = await FeatureControlService.restore(ctx, historyId, reason);
    revalidateAll();
    return result;
  });
}
