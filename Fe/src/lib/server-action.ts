import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { AppError, ROLE_DASHBOARD_PATHS } from "@esperance/ba";
import type { ActionResult } from "@/lib/action-result";

const DASHBOARD_PATHS = ["/dashboard", ...new Set(Object.values(ROLE_DASHBOARD_PATHS))];

/** Revalidates `/dashboard` and every canonical role dashboard route. */
export function revalidateDashboards() {
  for (const path of DASHBOARD_PATHS) {
    revalidatePath(path);
  }
}

/**
 * Runs a server action body and returns expected failures as values (see
 * action-result.ts). Only AppError messages — written for end users — are
 * returned; their `details` (which may hold database errors) never leave the
 * server. redirect()/notFound() from requireServiceContext still propagate.
 */
export async function runAction<T>(body: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await body() };
  } catch (err) {
    unstable_rethrow(err);
    if (err instanceof AppError) {
      return { ok: false, error: { code: err.code, message: err.message } };
    }
    throw err;
  }
}
