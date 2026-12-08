export * from "./types";
export * from "./validation/core";
export * from "./config/semantic-registry";
export * from "./config/performance-engine";
export * from "./config/kpi-catalog";
export * from "./config/terminology";
export {
  canPerform,
  canPerformAny,
  getPermissionScope,
  type AccessScope,
  type PermissionAction
} from "./authorization/matrix";

import type { AppRole } from "./types";

export const ALL_ROLES: readonly AppRole[] = [
  "admin",
  "ops_manager",
  "manager",
  "hr",
  "sdr",
  "bdm",
  "sales"
] as const;

export function formatInrFromPaise(paise: number | bigint): string {
  const rupees = Number(paise) / 100;
  if (!Number.isFinite(rupees)) return "₹0";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: rupees % 1 === 0 ? 0 : 2
  }).format(rupees);
}
