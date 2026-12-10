# EOS RBAC Audit & Dynamic Permission Architecture — 2026-12-10

Scope: phases 1–4 of the "EOS complete dynamic CRM, HRMS, Admin Control Center" spec.
Branch base: `feat/hr-onboarding-single-page` (484dfc6). Evidence = code read, unit tests,
read-only queries against the live project, and browser checks noted per item.
Nothing here claims more than was actually run.

## 1. How access is decided now

One resolver, `ba/src/authorization/resolver.ts` (`resolveEffectiveAccess`), evaluated per action:

1. **Eligibility** – employment not `active`/`on_notice`, account `disabled/suspended/revoked/not_created`, or archived → `none`.
2. **Protected system rules** – Admin's `settings:manage`, `user:manage_roles`, `user:create`, `audit:read` are locked to `all`;
   those four are never granted to a non-Admin (by override or custom role). Custom roles never apply to Admin profiles.
   Last-active-Admin protection stays in the DB (migration 0026).
3. **Explicit employee deny** (`employee_permission_overrides.mode = deny`, live window only).
4. **Employee grant** (`mode = allow`, with scope; expiry honoured).
5. **Role permissions** – the assigned **custom role** (replaces the template entirely), else the template role's
   `role_permissions` row, else the baseline `PERMISSION_MATRIX`.
6. **Default deny.**

Consumers: `AuthService` → `PermissionService.resolveActorAccess` (every request; no cross-request cache, so a change
applies on the assignee's next request; `profiles.permission_revision` is bumped for traceability), `canPerform` /
`requirePermission` in all services, `requirePageAccess` in all 50 dashboard pages, the sidebar, `/dashboard` + `/`
redirects, and the `/admin/employee-access` preview (which shows the source of every decision).

### Page registry
`ba/src/authorization/page-registry.ts` lists every dashboard route with the permission(s) it needs. Unregistered routes
are **denied**. Per-role dashboards (`/sdr/dashboard` …) are template-only; custom-role holders land on `/workspace`.

### Custom roles (interim storage)
Stored in `application_settings` key `rbac_custom_roles` (admin-only RLS, `is_sensitive = true`, hidden from the generic
settings editor), read with the service client during actor resolution, written with the admin's RLS client using
optimistic concurrency (`updated_at` match). Reason: migrations cannot be applied from this machine (no DB password /
CLI link). The table-based design is drafted in `ba/supabase/proposed/0031_custom_roles_tables.sql` (NOT applied).

Record scopes offered: own, assigned, direct reports, team, department, selected, org. Enforcement maps each to the
scopes services understand today, never wider: own/assigned→own, direct_reports/team/department→team, selected→limited, org→all.
Archived or deleted roles fail closed (assignees keep only signed-in workspace pages).

## 2. Route inventory

Permission column = page-registry requirement (`[scopes]` = only those scopes qualify). Backend = services the page calls.
Status: every row's guard is covered by unit tests in `ba/tests/central_permission_resolver.test.ts` and
`Fe/tests/navigation.test.ts`; browser verification is listed in §4.

| Route | Module | Permission | Backend services |
|---|---|---|---|
| `/dashboard` | workspace | signed-in | redirect |
| `/workspace` | workspace | signed-in | WorkItemService |
| `/inbox` | workspace | signed-in | WorkItemService |
| `/planner` | workspace | signed-in | WorkItemService, TagService |
| `/board` | workspace | signed-in | WorkItemService, TagService |
| `/notifications` | workspace | signed-in | NotificationService |
| `/my-attendance` | workspace | attendance:self | AttendanceService, LeaveService, LeavePolicyService |
| `/my-hr` | workspace | payslip:read | UserService, HRService, LeavePolicyService, PayrollService, HrLettersAndPoliciesService, HrLifecycleService, HrOnboardingService |
| `/my-id-card` | workspace | id_card:generate | UserService, IdCardService |
| `/my-performance` | performance | kpi:read | PerformanceService, KPIService |
| `/daily-updates` | performance | daily_update:submit | DailyUpdateService |
| `/admin/dashboard` | dashboards | settings:manage + template admin, no custom role | - |
| `/operations/dashboard` | dashboards | signed-in + template ops_manager, no custom role | - |
| `/manager/dashboard` | dashboards | signed-in + template manager, no custom role | - |
| `/hr/dashboard` | dashboards | signed-in + template hr, no custom role | - |
| `/sdr/dashboard` | dashboards | signed-in + template sdr, no custom role | - |
| `/bdm/dashboard` | dashboards | signed-in + template bdm, no custom role | - |
| `/sales/dashboard` | dashboards | signed-in + template sales, no custom role | - |
| `/employees/new` | people | user:create OR onboarding:manage | redirect |
| `/employees/[id]` | people | employee:read_directory | RecordRefService, UserService, HRService, EmployeeBankingService, HrOnboardingService, HrLifecycleService, AttendanceService, IdCardService, HrLettersAndPoliciesService, LeavePolicyService, LeaveService, PayrollService, TeamService, PermissionService, PresenceService |
| `/employees` | people | employee:read_directory[limited/team/all] | UserService, TeamService, HrOnboardingService |
| `/organization/hierarchy` | people | employee:read_directory[limited/team/all] | UserService |
| `/organization/departments` | people | employee:read_directory[limited/team/all] | redirect |
| `/organization/teams` | people | employee:read_directory[limited/team/all] | redirect |
| `/teams` | people | employee:read_directory[limited/team/all] | TeamService, HrOnboardingService |
| `/leads/[id]` | crm | lead:read | LeadService, RecordRefService, TagService, UserService |
| `/leads` | crm | lead:read | LeadService, ReportService, TagService, UserService |
| `/clients/register` | crm | client:register_prospect | LeadService |
| `/clients/[id]` | crm | client:read | ClientService, RecordRefService, UserService, TagService |
| `/clients` | crm | client:read | ClientService, TagService, UserService |
| `/transfers` | crm | transfer:initiate | TransferService, UserService, LeadService |
| `/activities` | crm | activity:read | ActivityService |
| `/meetings` | crm | meeting:manage | MeetingService |
| `/uploads` | crm | lead:import OR work:import | ImportService |
| `/deals` | sales | deal:read[own/team/all] | DealService |
| `/proposals` | sales | proposal:manage | ProposalService |
| `/onboarding` | sales | onboarding:finalize | OnboardingService, SettingsService, UserService |
| `/hr/onboarding` | hr | onboarding:read | HrOnboardingService, HRService, TeamService, UserService, LeavePolicyService, PayrollService, HrLettersAndPoliciesService |
| `/hr/leave` | hr | leave_policy:manage | LeavePolicyService, LeaveService, AttendanceService, UserService |
| `/hr/payroll` | hr | payroll:read | PayrollService, UserService |
| `/hr/documents` | hr | hr_document:manage[all/team] | HRService, UserService |
| `/hr/id-cards` | hr | id_card:revoke OR id_card:manage_templates | IdCardService, CompanySettingsService, UserService |
| `/hr/letters` | hr | hr_letter:manage | HrLettersAndPoliciesService, UserService |
| `/hr/offboarding` | hr | offboarding:manage OR asset:manage | HrLifecycleService, UserService |
| `/hr` | hr | hiring:manage | HRService, HrOnboardingService |
| `/manager/team-attendance` | hr | attendance:read_team | AttendanceService, LeaveService |
| `/admin/attendance` | hr | attendance:read_team[all] | AttendanceService, LeaveService |
| `/admin/employee-availability` | hr | attendance:read_team | PresenceService |
| `/performance/[employeeId]` | performance | kpi:read | PerformanceService, KPIService |
| `/performance` | performance | kpi:read[team/all] | PerformanceService, KPIService |
| `/reports` | performance | report:export | ReportService |
| `/audit-logs` | admin | audit:read | AuditService |
| `/settings` | admin | settings:manage | SettingsService, TagService, KPIService, PermissionService |
| `/admin/roles/new` | admin | user:manage_roles | CustomRoleService |
| `/admin/roles` | admin | user:manage_roles | CustomRoleService |
| `/admin/employee-access` | admin | user:manage_roles | CustomRoleService |
| `/admin/managers/new` | admin | user:manage_roles | CustomRoleService |
| `/admin/managers` | admin | user:manage_roles | CustomRoleService |

DB/R2 dependencies: all routes use Supabase (RLS per `profiles.role`); R2 is used by `/hr/onboarding`, `/hr/documents`,
`/employees/[id]` (documents/photo), `/my-hr`, `/hr/letters`, `/hr/id-cards`, `/uploads` via `Fe/src/app/api/files/*`.

## 3. Issue register

| ID | Sev | Status | Evidence | Issue |
|---|---|---|---|---|
| RB-01 | P1 | **Fixed** | 50 page files used `allowedRoles` / bare actions | Page guards used hardcoded role arrays, so a new role could never be granted a page. All dashboard pages now call `requirePageAccess(<route>)` backed by the registry; `allowedRoles` removed from `requireServiceContext`. |
| RB-02 | P1 | **Fixed** | `Fe/src/lib/navigation.ts` had 26 role lists | Sidebar used its own role lists that disagreed with page guards (e.g. HR could open `/audit-logs` by URL but not see it). Sidebar now uses the same registry check. Visible change: HR now sees *Audit Logs* (its limited, HR-filtered view already existed in `AuditService`). |
| RB-03 | P1 | **Fixed** | `permission.service.ts` | Employee overrides could grant protected Admin capabilities (`user:manage_roles` etc.) to non-Admins. Resolver now refuses. Live data had 0 override rows, so no one lost access. |
| RB-04 | P1 | **Fixed** | `settings.service.ts` | The generic settings editor could overwrite any key; it now refuses `rbac_custom_roles` and hides it from the list. |
| RB-05 | P1 | Open – needs DB access | `0005`, `0027` policies use `app_role() IN (...)` | **RLS ignores custom roles.** A custom-role holder keeps their template role's database access; with their own JWT and the public publishable key they could query PostgREST directly for what the template allows even if the custom role denies it. Mitigation now: choose the least-privileged template (the editor says so). Fix: proposed 0031 + rewriting policies to `app_effective_scope()`. |
| RB-06 | P1 | Open | 134 matches remain (`grep role ===`), mostly `work-item` (22), `transfer` (14), `file` (14), `deal` (7) services, `role-dashboards.tsx` (7) | Service-level business rules still branch on `actor.role`. Custom-role holders are treated as their template role in those branches (each is behind a `requirePermission` first, so the custom role still gates entry). Convert per service with tests. |
| RB-07 | P2 | Open | `UserService.listActiveManagers` | Manager pickers list only `admin/ops_manager/manager` template holders; a custom role that manages people will not appear. |
| RB-08 | P2 | Open | `role-dashboards.tsx` | Dashboard widgets are fixed per template role; no configurable widget layer yet (phase 4 remainder). Custom roles get My Workspace. |
| RB-09 | P2 | Open | resolver mapping | `department` scope is enforced as team and `selected` as limited until department/selection filters exist in services. Documented in the role editor. |
| RB-10 | P2 | Open | interim store | Custom roles live in one JSON settings row (optimistic locking, audited) instead of tables; fine for tens of roles, not for history queries. Replace with proposed 0031. |
| RB-11 | P3 | Open | `ba/package.json` | `ba` has no ESLint config; only `Fe` is linted. |
| RB-12 | P3 | Open | `AuthService` | Each request runs 3 permission queries in parallel (role rows, overrides, role registry) with no revision-keyed cache. Acceptable now; add a cache keyed on `permission_revision` if latency matters. |
| RB-13 | P3 | Open | build | `next build` worker crashed once with Windows status 0xC0000006 (I/O page error) before compiling; repo has `node_modules_bad_*` folders from earlier disk trouble. Check the disk. |

No P0 (actively exploitable without credentials) issue was found in the code read.

## 4. Verification performed
See the session report (relayed to the parent session) for exact commands and results.
