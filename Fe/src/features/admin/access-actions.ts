"use server";

import { revalidatePath } from "next/cache";
import { CustomRoleService, UserService, type RecordScope } from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { revalidateDashboards, runAction } from "@/lib/server-action";

export interface RoleFormPayload {
  name: string;
  description: string;
  templateRole: string;
  permissions: Array<{ action: string; scope: RecordScope }>;
  reason: string;
}

function revalidateAccess() {
  revalidatePath("/admin/roles");
  revalidatePath("/admin/employee-access");
  revalidatePath("/", "layout");
  revalidateDashboards();
}

export async function createCustomRoleAction(payload: RoleFormPayload) {
  return runAction(async () => {
    const ctx = await requirePageAccess("/admin/roles/new");
    const role = await CustomRoleService.createRole(ctx, payload);
    revalidateAccess();
    return { id: role.id };
  });
}

export async function updateCustomRoleAction(roleId: string, payload: RoleFormPayload) {
  return runAction(async () => {
    const ctx = await requirePageAccess("/admin/roles/new");
    const role = await CustomRoleService.updateRole(ctx, roleId, payload);
    revalidateAccess();
    return { id: role.id, revision: role.revision };
  });
}

export async function setCustomRoleStatusAction(roleId: string, status: "active" | "archived", reason: string) {
  return runAction(async () => {
    const ctx = await requirePageAccess("/admin/roles");
    await CustomRoleService.setRoleStatus(ctx, roleId, status, { reason });
    revalidateAccess();
    return { id: roleId, status };
  });
}

export async function assignCustomRoleAction(userId: string, roleId: string | null, reason: string) {
  return runAction(async () => {
    const ctx = await requirePageAccess("/admin/employee-access");
    const res = await CustomRoleService.assignRole(ctx, userId, { roleId, reason });
    revalidateAccess();
    return res;
  });
}

export async function assignReportingManagerAction(managerId: string, employeeIds: string[], reason: string) {
  return runAction(async () => {
    const ctx = await requirePageAccess("/admin/managers/new");
    const failures: string[] = [];
    for (const employeeId of employeeIds) {
      try {
        await UserService.updateRoleAndTeam(ctx, employeeId, { reportingManagerId: managerId, reason });
      } catch (err) {
        failures.push(err instanceof Error ? err.message : "Update failed");
      }
    }
    revalidatePath("/admin/managers");
    revalidatePath("/organization/hierarchy");
    return { updated: employeeIds.length - failures.length, failures };
  });
}
