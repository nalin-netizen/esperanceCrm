import { MODULE_LABELS, MODULE_SECTIONS } from "@esperance/ba/shared-core";

export interface Crumb {
  label: string;
  href?: string;
}

const ROLE_DASHBOARD_LABELS: Record<string, string> = {
  "/admin/dashboard": "Administrator",
  "/operations/dashboard": "Operations",
  "/manager/dashboard": "Manager",
  "/sdr/dashboard": "SDR",
  "/bdm/dashboard": "BDM",
  "/sales/dashboard": "Sales",
  "/hr/dashboard": "Human Resources"
};

/** Child pages whose segment name means something different under its module. */
const NESTED_LABELS: Record<string, string> = {
  "hr/onboarding": "Employee Onboarding"
};

/**
 * Breadcrumbs for the header, from the URL plus (on record pages) the record's
 * name, which the page supplies. Never shows raw ids: an unnamed record
 * segment reads "Details" until the page provides the name.
 *
 *   /employees/esp-e-0005  ->  Organization / Employees / Rahul Sharma
 *   /sdr/dashboard         ->  SDR / Dashboard
 */
export function buildBreadcrumbs(pathname: string, recordTitle: string | null): Crumb[] {
  const roleLabel = ROLE_DASHBOARD_LABELS[pathname];
  if (roleLabel) {
    return [{ label: roleLabel }, { label: "Dashboard" }];
  }

  const [moduleSeg, childSeg] = pathname.split("/").filter(Boolean);
  if (!moduleSeg) return [];
  const moduleLabel = MODULE_LABELS[moduleSeg];
  if (!moduleLabel) return [];

  const crumbs: Crumb[] = [];
  const section = MODULE_SECTIONS[moduleSeg];
  if (section && section !== moduleLabel) crumbs.push({ label: section });
  crumbs.push({
    label: moduleLabel,
    href: moduleSeg === "organization" ? "/organization/hierarchy" : `/${moduleSeg}`
  });

  if (childSeg) {
    crumbs.push({
      label: NESTED_LABELS[`${moduleSeg}/${childSeg}`] ?? MODULE_LABELS[childSeg] ?? recordTitle ?? "Details"
    });
  }
  // The current page is never a link.
  const last = crumbs[crumbs.length - 1];
  if (last) delete last.href;
  return crumbs;
}
