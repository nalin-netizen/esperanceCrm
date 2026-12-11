import type { Metadata } from "next";
import Link from "next/link";
import {
  AppError,
  CustomRoleService,
  FeatureControlService,
  type FeatureOverviewItem
} from "@esperance/ba";
import { requirePageAccess } from "@/lib/supabase/server";
import { PageHeader } from "@/components/shared/kpi-card";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, ErrorState, tabButtonClass } from "@/components/ui/primitives";
import { EmployeeSelect, FeatureChangeButton, RestoreHistoryButton, type ScopeOptions } from "@/features/admin/feature-control";

export const metadata: Metadata = { title: "Feature Control" };
export const dynamic = "force-dynamic";

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "modules", label: "Modules & Pages" },
  { id: "actions", label: "Features & Actions" },
  { id: "system", label: "System Features" },
  { id: "employee", label: "Employee view" },
  { id: "history", label: "Change History" }
] as const;
type TabId = (typeof TABS)[number]["id"];

function fmt(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
}

function StatusBadge({ item }: { item: FeatureOverviewItem }) {
  if (item.protected) return <Badge tone="info">Protected</Badge>;
  const s = item.orgStatus;
  if (s.available) return <Badge tone="success">On</Badge>;
  if (s.source === "parent" || s.source === "dependency") return <Badge tone="warning">Off via {s.blockedBy}</Badge>;
  return <Badge tone="danger">Off for everyone</Badge>;
}

function Settings({ item, options }: { item: FeatureOverviewItem; options: ScopeOptions }) {
  if (!item.configs.length) return <span className="text-xs text-muted-foreground">Inherits</span>;
  return (
    <ul className="space-y-1">
      {item.configs.map((c) => (
        <li key={`${c.scopeType}:${c.scopeRef}`} className="flex flex-wrap items-center gap-2 text-xs">
          <Badge tone={c.mode === "disabled" ? "danger" : "success"}>{c.mode}</Badge>
          <span>{c.scopeLabel}</span>
          {c.state !== "active" ? <Badge tone="neutral">{c.state}</Badge> : null}
          {c.expiresAt ? <span className="text-muted-foreground">until {fmt(c.expiresAt)}</span> : null}
          <span className="text-muted-foreground" title={c.reason}>
            · {c.updatedByName ?? "Admin"}, {fmt(c.updatedAt)}
          </span>
          <FeatureChangeButton
            featureKey={item.key}
            featureLabel={item.label}
            options={options}
            initial={{ scopeType: c.scopeType, scopeRef: c.scopeRef, mode: c.mode }}
            label="Edit"
          />
        </li>
      ))}
    </ul>
  );
}

function FeatureTable({ items, options, showPages }: { items: FeatureOverviewItem[]; options: ScopeOptions; showPages?: boolean }) {
  return (
    <table className="w-full text-sm">
      <thead className="border-b border-border text-left text-xs text-muted-foreground">
        <tr>
          <th className="px-4 py-2 font-medium">Feature</th>
          <th className="px-4 py-2 font-medium">Status</th>
          <th className="px-4 py-2 font-medium">Settings</th>
          <th className="px-4 py-2" />
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {items.map((f) => (
          <tr key={f.key} className="align-top">
            <td className={`px-4 py-2 ${f.parent && f.kind !== "action" ? "pl-10" : ""}`}>
              <div className="font-medium">{f.label}</div>
              <div className="text-xs text-muted-foreground">
                <code>{f.key}</code>
                {f.description ? ` · ${f.description}` : ""}
              </div>
              {showPages && f.pages.length ? <div className="text-xs text-muted-foreground">Pages: {f.pages.join(", ")}</div> : null}
              {f.dependsOn.length ? <div className="text-xs text-muted-foreground">Needs: {f.dependsOn.join(", ")}</div> : null}
              {f.dependents.length ? <div className="text-xs text-muted-foreground">Needed by: {f.dependents.join(", ")}</div> : null}
            </td>
            <td className="px-4 py-2">
              <StatusBadge item={f} />
            </td>
            <td className="px-4 py-2">{f.protected ? <span className="text-xs text-muted-foreground">Cannot be switched off</span> : <Settings item={f} options={options} />}</td>
            <td className="px-4 py-2 text-right">
              {f.protected ? null : <FeatureChangeButton featureKey={f.key} featureLabel={f.label} options={options} label="Add setting" />}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default async function FeatureControlPage({ searchParams }: { searchParams: Promise<{ tab?: string; employee?: string; q?: string }> }) {
  const ctx = await requirePageAccess("/admin/feature-control");
  const sp = await searchParams;
  const tab: TabId = (TABS.find((t) => t.id === sp.tab)?.id ?? "overview") as TabId;

  let overview: Awaited<ReturnType<typeof FeatureControlService.overview>>;
  try {
    overview = await FeatureControlService.overview(ctx);
  } catch (err) {
    if (err instanceof AppError && err.code === "FEATURE_CONTROL_UNAVAILABLE") {
      return (
        <div className="space-y-5">
          <PageHeader title="Feature Control" description="Switch modules, pages, actions and system features on or off." />
          <ErrorState title="Not set up yet" message={err.message} />
        </div>
      );
    }
    throw err;
  }

  const [scope, people] = await Promise.all([FeatureControlService.scopeOptions(ctx), CustomRoleService.listPeople(ctx)]);
  const employees = people
    .filter((p) => !p.archived_at && (p.employment_status === "active" || p.employment_status === "on_notice"))
    .map((p) => ({ value: p.id, label: `${p.full_name}${p.employee_code ? ` · ${p.employee_code}` : ""}` }));
  const options: ScopeOptions = { ...scope, employees };
  const { items, totals } = overview;

  const modulesAndPages = items.filter((f) => f.kind === "module" || f.kind === "page");
  const actionGroups = items
    .filter((f) => f.kind === "module")
    .map((m) => ({ module: m, actions: items.filter((a) => a.kind === "action" && a.key.startsWith(`${m.key}.`)) }))
    .filter((g) => g.actions.length);
  const system = items.filter((f) => f.kind === "system");
  const offAtOrg = items.filter((f) => !f.orgStatus.available && f.kind !== "action");
  const withSettings = items.filter((f) => f.configs.length);

  const history = tab === "history" ? await FeatureControlService.history(ctx, { q: sp.q }) : [];
  const effective = tab === "employee" && sp.employee ? await FeatureControlService.effectiveForEmployee(ctx, sp.employee).catch(() => null) : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Feature Control"
        description="Switch modules, pages, actions and system features on or off for the organisation, a role, a custom role, a department, a team or one employee. This only removes access: permissions still come from Roles & Permissions and Employee Access, and both checks must pass."
      />

      <nav className="flex flex-wrap gap-1" aria-label="Feature Control sections">
        {TABS.map((t) => (
          <Link key={t.id} href={`/admin/feature-control?tab=${t.id}`} className={tabButtonClass(t.id === tab)}>
            {t.label}
          </Link>
        ))}
        <Link href="/admin/roles" className={tabButtonClass(false)}>
          Role Configuration ↗
        </Link>
        <Link href="/admin/employee-access" className={tabButtonClass(false)}>
          Employee Overrides ↗
        </Link>
      </nav>

      {tab === "overview" ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              ["Modules", totals.modules],
              ["Page groups", totals.pageGroups],
              ["Actions", totals.actions],
              ["System features", totals.systemFeatures],
              ["Saved settings", totals.settings],
              ["Off for everyone", offAtOrg.length]
            ].map(([label, value]) => (
              <Card key={label}>
                <CardContent className="p-4">
                  <div className="text-xs text-muted-foreground">{label}</div>
                  <div className="text-2xl font-semibold">{value}</div>
                </CardContent>
              </Card>
            ))}
          </div>
          <Card>
            <CardHeader>
              <CardTitle>Features with settings ({withSettings.length})</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {withSettings.length ? (
                <FeatureTable items={withSettings} options={options} />
              ) : (
                <div className="p-6">
                  <EmptyState title="Everything inherits the default" description="All features are on. Add a setting from Modules & Pages, Features & Actions or System Features." />
                </div>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>How settings combine</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-sm text-muted-foreground">
              <p>Organisation-wide Disable is absolute: no narrower setting can turn the feature back on.</p>
              <p>Otherwise the most specific live setting wins: employee, then team, department, custom role, role, organisation. No setting means On.</p>
              <p>A feature is also off when its parent module or a feature it depends on is off. Administration and core workspace pages are protected and cannot be switched off.</p>
              <p>Not available yet: Workflow Rules, Dashboard Widgets, Reports &amp; KPIs and Notifications toggles. They are not shown as switches because nothing would enforce them yet.</p>
            </CardContent>
          </Card>
        </>
      ) : null}

      {tab === "modules" ? (
        <Card>
          <CardContent className="p-0">
            <FeatureTable items={modulesAndPages} options={options} showPages />
          </CardContent>
        </Card>
      ) : null}

      {tab === "actions"
        ? actionGroups.map((g) => (
            <Card key={g.module.key}>
              <CardHeader>
                <CardTitle>
                  {g.module.label} {g.module.orgStatus.available ? null : <Badge tone="danger">module off</Badge>}
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <FeatureTable items={g.actions} options={options} />
              </CardContent>
            </Card>
          ))
        : null}

      {tab === "system" ? (
        <Card>
          <CardContent className="p-0">
            <FeatureTable items={system} options={options} />
          </CardContent>
        </Card>
      ) : null}

      {tab === "employee" ? (
        <Card>
          <CardHeader>
            <CardTitle>Effective availability for one employee</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <EmployeeSelect employees={employees} selected={sp.employee ?? null} />
            {sp.employee && !effective ? <ErrorState title="Not found" message="That employee is not active." /> : null}
            {effective ? (
              <table className="w-full text-sm">
                <thead className="border-b border-border text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-2 font-medium">Feature</th>
                    <th className="py-2 font-medium">Available</th>
                    <th className="py-2 font-medium">Why</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {effective.features.map((f) => (
                    <tr key={f.key}>
                      <td className="py-1.5">
                        {f.label} <code className="text-xs text-muted-foreground">{f.key}</code>
                      </td>
                      <td className="py-1.5">
                        <Badge tone={f.available ? "success" : "danger"}>{f.available ? "Yes" : "No"}</Badge>
                      </td>
                      <td className="py-1.5 text-xs text-muted-foreground">
                        {f.source}
                        {` (resolved setting: ${f.ownMode})`}
                        {f.blockedBy ? ` → ${f.blockedBy}` : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            <p className="text-xs text-muted-foreground">
              This shows availability only. For the full permission picture (what they can do with each feature), open{" "}
              <Link className="underline" href={sp.employee ? `/admin/employee-access?employee=${sp.employee}` : "/admin/employee-access"}>
                Employee Access
              </Link>
              , which applies the same feature settings.
            </p>
          </CardContent>
        </Card>
      ) : null}

      {tab === "history" ? (
        <Card>
          <CardHeader>
            <CardTitle>Change history</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <form className="border-b border-border p-4" action="/admin/feature-control">
              <input type="hidden" name="tab" value="history" />
              <input
                name="q"
                defaultValue={sp.q ?? ""}
                placeholder="Search feature, scope, reason or person"
                className="h-9 w-full max-w-md rounded-md border border-border bg-background px-3 text-sm"
              />
            </form>
            {history.length ? (
              <table className="w-full text-sm">
                <thead className="border-b border-border text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">When</th>
                    <th className="px-4 py-2 font-medium">Feature</th>
                    <th className="px-4 py-2 font-medium">Scope</th>
                    <th className="px-4 py-2 font-medium">Change</th>
                    <th className="px-4 py-2 font-medium">Reason</th>
                    <th className="px-4 py-2 font-medium">By</th>
                    <th className="px-4 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {history.map((h) => (
                    <tr key={h.id} className="align-top">
                      <td className="px-4 py-2 text-xs">{fmt(h.changedAt)}</td>
                      <td className="px-4 py-2">
                        {h.featureLabel}
                        <div className="text-xs text-muted-foreground">
                          <code>{h.featureKey}</code>
                        </div>
                      </td>
                      <td className="px-4 py-2 text-xs">{h.scopeLabel}</td>
                      <td className="px-4 py-2 text-xs">
                        {h.previousMode ?? "inherit"} → {h.newMode ?? "inherit"}
                        {h.restoredFrom ? <div className="text-muted-foreground">restore of #{h.restoredFrom}</div> : null}
                      </td>
                      <td className="px-4 py-2 text-xs">{h.reason}</td>
                      <td className="px-4 py-2 text-xs">{h.changedByName ?? "—"}</td>
                      <td className="px-4 py-2 text-right">
                        <RestoreHistoryButton
                          historyId={h.id}
                          summary={`${h.featureLabel} for ${h.scopeLabel} goes back to ${h.previousMode ?? "inherit"}`}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="p-6">
                <EmptyState title="No changes yet" description="Every change is recorded here with its reason and cannot be edited or deleted." />
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
