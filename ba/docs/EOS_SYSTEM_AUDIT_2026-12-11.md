# EOS — Read-only system audit, 2026-12-11

Audit mode: read-only. No code, schema, permission, account, data or R2 object was changed for this audit. Database checks were read-only `SELECT`s against the system catalog and aggregate counts, run in the Supabase SQL editor as the project owner. This report is the only file written.

---

## Remediation log

| Issue | Status | Change |
|---|---|---|
| P1-005 | **Fixed and applied to production 2026-12-11** | `ba/supabase/migrations/0034_profile_hr_field_guard.sql` (sha256 `80175d2c…c28b`, checksum-verified in the editor before running) extends `tg_protect_profile_privilege_fields`: HR-owned columns may be changed only by an active Admin, or by active HR on another employee's row; self-service is limited to name, preferred name, phone and avatar. Recorded as `0034` in `supabase_migrations.schema_migrations`. Live check: trigger enabled, BEFORE UPDATE, new logic present, not executable by `authenticated`. Behaviour test (one statement that always ends in an exception, so it is rolled back) impersonating the active manager's JWT claims: designation self-edit **blocked**, preferred name/phone **allowed**; the schedule case was skipped (no schedule set). The test ran as the owner with claims set, so it exercised the trigger, not RLS. |
| P1-006 | Fixed in code, unit tested | `requireApiContext` returns 403 `PASSWORD_CHANGE_REQUIRED` (only `/api/auth/change-password` opts out); `requireServiceContext` redirects to `/change-password`, which covers every page and server action. Test: `Fe/tests/first-login-gate.test.ts` (4 cases). Not yet exercised with a real temporary-password session. |
| P1-003 | Fixed in code, unit tested | `FileService.requestDownloadUrl` no longer requires lead/client/deal/proposal/project files to be the caller's own upload. It applies the record's own access rule (`assertCrmEntityAccess`: current handler after a transfer, team scope, managers) and, for work attachments, `WorkItemService.getVisible` (owner, assigner, **reviewer**, admin/ops for non-private). Per-type rules kept: HR cannot open commercial files, proposals need `proposal:manage`, SDR cannot open deal files. Tests in `ba/tests/crm_collaboration.test.ts` (BDM opens SDR's client file; reviewer opens work attachment; unrelated employee refused). Not exercised against real R2 objects. |
| P2-002 | **Applied to production 2026-12-11** (0036, sha256 `59c2830b…23a6`, checksum-verified) | Live check: anon EXECUTE on `generate_employee_code()` = false; authenticated, service_role, supabase_auth_admin = true; anon-executable SECURITY DEFINER functions 16 → 13. `0036_security_followups.sql` revokes `generate_employee_code()` from PUBLIC/anon (keeps authenticated, service_role, supabase_auth_admin, because it is the `profiles.employee_code` default) and the two permission-revision trigger functions. The read-only RLS helpers stay executable by anon: 227 policies apply to every role and call them, so revoking would turn signed-out empty results into errors. |
| P2-004 | **Applied to production 2026-12-11** (0036) | Live check: `hr_document:read` is now manager=own, ops_manager=own; permission-revision triggers still enabled. Not yet exercised with a signed-in manager downloading their own file. | `matrix.ts` and `0036` give manager / ops_manager `hr_document:read = own` (only rows still at the original `none` change). Production reads `role_permissions`, so the code change alone has no effect until 0036 is applied. |
| P2-003 | Deferred | The zod fix needs zod 4 (a major version change across every schema in `ba` and `Fe`); planned as its own change. The postcss advisory is inside next and build-time only. |
| REG-0033 | **Regression found and fixed in production 2026-12-11** (0037, sha256 `a5e84149…9855`) | 0033 made `work_items_select` and `projects_select` read each other's table, so every read of either failed with 42P17 "infinite recursion" (My Work, Board, Planner, Projects, all roles). Reported by the owner from `/workspace`. 0037 moves both cross-table checks into SECURITY DEFINER helpers (`app_manages_project`, `app_has_project_work`); visibility unchanged. Tested first in a rolled-back block, then applied. Live check after applying: Admin reads own work; every public table read as Admin and as a manager with no error other than permission denied. Missed by the unit tests because the local store has no RLS. |

### P1-002 — Plan to disable the QA Admin (approved by the owner 2026-12-11, not yet executed)

**Findings (read-only, 2026-12-11):**

| Admin | State | Auth |
|---|---|---|
| `ESP-E-0001` (Nalin) | active / active | Email confirmed; last sign-in 2026-12-10 13:10 UTC; **no MFA factor** |
| `ESP-E-0004` ("ZZ Audit Test admin") | inactive / disabled | Banned until 2126; already safe |
| `ESP-QA-353966-1` ("QA Admin 353966") | **active / active** | **Never signed in**, email not confirmed, no sessions, no MFA |

- The QA account's 26 audit entries all fall in 36 seconds on 2026-12-10 12:06 UTC: an automated run (HR onboarding, 7 document uploads and verifications, bank account add and verify, ID card issue, one activation).
- The employee profile that run activated no longer exists.
- The account owns no leads, clients or work items and has no direct reports, so disabling it removes nothing from anyone.
- The last-active-Admin trigger allows the change, because `ESP-E-0001` stays active.

**Steps (to be done by Nalin, signed in as Admin; not by Claude):**
1. Confirm `ESP-E-0001` can sign in today. This is the "named Admin verified" condition.
2. Open **Employees → QA Admin 353966 → Account access** and set **Disabled**, with reason "Test admin from automated QA run on 2026-12-10; no human owner".
   This runs `UserService.setAccountStatus`, which sets `account_status = disabled`, bans the auth user for 100 years, revokes sessions through `rpc_revoke_user_sessions`, and writes `user.account_status_changed` to the audit log.
   Keep the record: do not delete it, because its audit history must remain.
3. Check: the profile shows `disabled`, `auth.users.banned_until` is set, and an audit row exists. Claude can run this check read-only.

**Follow-ups this exposed:**
- After step 2, Nalin is the **only** active Admin and has no MFA. Recommended: turn on MFA for `ESP-E-0001`, and provision a second **named** Admin (break-glass) through the normal invite flow.
- No file in this repository creates `ESP-QA-*` codes, so the run came from outside the repo (an external script or an earlier tool session). Whoever runs such tests should point them at an isolated project.

## 1. Executive summary

| Item | Value |
|---|---|
| Commit inspected | `b4a05d1` on `feat/hr-onboarding-single-page`, **plus uncommitted work in the tree** (migration 0033 services and UI: comments, reminders, projects). Findings marked *(uncommitted)* are about that work. |
| Environment | Windows dev machine; Next.js 15.5.29 / React 19; Supabase project `mjnxvswkuijhemzexjxz` (production); Cloudflare R2 (not reachable from this audit) |
| Pages discovered | 69 (`page.tsx`), 63 registered in the page registry, 6 public auth/verify pages |
| Pages tested in a browser | 1 signed out (`/reminders` → `/login`). **No signed-in page was exercised in this audit** (see §15). |
| APIs discovered | 27 route handlers + 189 exported server actions in 8 files |
| APIs tested live | 0. All API findings come from code inspection. |
| Roles tested signed in | 0 of 7 template roles; 0 custom roles exist (see §15) |
| Workflows executed end-to-end live | 0. Workflow logic was read in code, and the automated suites were run (see §13). |
| Confirmed issues | **14** (P0: 0 · P1: 6 · P2: 5 · P3: 3) |
| Suspected issues | 4 |
| Blocked checks | 11 groups (§15) |
| Release readiness | **Not ready for go-live as a full operating system.** No confirmed critical leak, but scheduled jobs (KPIs, reminders, daily-report alerts) do not run in production, most roles have never been verified signed in, and file access breaks the transfer and review workflows. |

"Confirmed" means proven by source code or by a live catalog or query result. It does **not** mean reproduced through the UI. The *Verification status* column says which applies.

---

## 2. P0 — Critical issues

**No P0 issue was confirmed.** These P0 candidates were checked and passed:

| Check | Result | Evidence |
|---|---|---|
| Every `public` table has RLS enabled | Pass | Catalog query: 0 tables with `relrowsecurity = false` |
| Every RLS table has at least one policy | Pass | 0 tables with RLS on and no policy |
| Storage buckets private | Pass | `storage.buckets`: `private` and `hr_confidential`, both `public = false` |
| Self-promotion to Admin through the REST API (`profiles` UPDATE on own row) | Blocked by trigger | Policy `profiles_admin_update` allows `id = auth.uid()`, but trigger `tg_protect_profile_privilege_fields` rejects changes to role, team, manager, employment status, `must_change_password`, employee code and email by non-admins |
| Views bypassing RLS | Pass | All `public` views have `security_invoker` |
| `SECURITY DEFINER` functions without a fixed `search_path` | Pass | None found |
| Salary, bank, payslip and private-profile tables readable by non-HR users | Pass (policy level) | `employee_bank_accounts`, `employee_compensation`, `payslips`: admin/HR or own row; `employee_private`, `salary_structures`: admin/HR only |
| Secrets committed to git | Pass | Only `.env.example` placeholders are tracked; only `NEXT_PUBLIC_SUPABASE_URL` / publishable / anon key are public |
| Last-active-Admin protection | Pass | Trigger `tg_profiles_keep_active_admin` with advisory lock |
| Approval bypass by drag-and-drop to Done | Pass | Service check `work-item.service.ts:1702`, plus DB trigger `tg_work_items_review_guard` (0031/0032) |

Policies were read from the catalog. They were **not** exercised with non-privileged JWTs (§15).

---

## 3. P1 — High-priority issues

### P1-001 — Scheduled jobs are not scheduled in production (KPIs, daily-report alerts, reminders, attendance finalisation)
- **Category / module:** Background jobs · KPI, daily reports, reminders, attendance
- **Route / API:** `POST /api/cron/[job]` · **Role:** all
- **Expected:** These jobs run on a schedule: `daily_update_reminder_6pm`, `daily_update_deadline_7pm`, `missed_update_alert_9pm`, `daily_kpi_snapshot_11pm`, `performance_notifications_daily`, `monthly_kpi_rollover`, `weekly_kpi_digest`, `attendance_end_of_day_finalize`, `reminders_due_dispatch`.
- **Actual:** `job_execution_history` in production contains only `mark_missed_daily_updates` (pg_cron, 3 runs, last 2026-12-10 13:30 UTC). None of the HTTP-triggered jobs has ever run. `kpi_snapshots` has **0 rows**. The repo has no scheduler (`vercel.json` and `.github/workflows` are both absent).
- **Root cause:** confirmed. The jobs need an external caller with `CRON_SECRET`, and none is configured.
- **Files:** `Fe/src/app/api/cron/[job]/route.ts:6-16`, `ba/src/jobs/index.ts`
- **Tables:** `job_execution_history`, `kpi_snapshots`, `notifications`, `reminders`, `attendance_records`
- **Business impact:** KPI and performance dashboards have no snapshot history, nobody receives daily-report alerts, due reminders are never notified, and attendance is never finalised.
- **Fix:** Configure a scheduler (Vercel Cron, Supabase pg_cron + `pg_net`, or GitHub Actions) for each job, then check `job_execution_history` after the first day.
- **Complexity:** Low · **Dependencies:** hosting platform, `CRON_SECRET` · **Verification:** confirmed by live query

### P1-002 — A test Admin account is active in production
- **Category:** Admin governance · **Module:** Accounts
- **Actual:** `profiles` has an active Admin with employee code `ESP-QA-353966-1` (`employment_status = active`, `account_status = active`). The `QA` code shows it is a test account. Separately, the Admin `ESP-E-0004` is inactive/disabled, and `ESP-E-0001` is the other active Admin.
- **Expected:** Only named, verified people hold Admin in production. Test admins are disabled or removed once a replacement is verified.
- **Security impact:** Full Admin rights, including roles, permissions and payroll approval. Who holds its credentials is unknown to this audit.
- **Fix:** Decide who owns it. Disable it once a named Admin is verified (respecting the "do not demote Nalin until a replacement Admin is verified" constraint), and review its audit log entries.
- **Complexity:** Low · **Verification:** confirmed by live query; credentials and usage not checked
- **Reported separately as an Admin governance issue (Part 12).** This audit did not inspect which person or email maps to each code, and no account was modified.

### P1-003 — Transfer recipients, managers and reviewers cannot download record and work files
- **Category:** Functional / authorization (over-restrictive) · **Module:** Files, transfers, reviews
- **Routes / API:** `GET /api/files/download` → `FileService.requestDownloadUrl`
- **Roles:** Manager, BDM after a transfer, any reviewer
- **Expected:** Anyone allowed to work on the record can open its files: the current handler after a transfer, the team's manager, and the reviewer of submitted work.
- **Actual, from code:**
  - For lead, client, deal and proposal files, every non-admin/ops user must be the file's uploader (`file.service.ts:400-406`: `file.owner_id !== ctx.actor.userId` → 403). A BDM who receives a client cannot open files the SDR uploaded, and a manager cannot open the team's files.
  - Work-item attachments are allowed only for the work owner, its creator, or admin/ops when not private (`file.service.ts:371-377`). The **reviewer** (`reviewer_id`) is not allowed, so a reviewer cannot open a designer's or developer's submitted files unless they also created the task.
  - The database policy `files_select` (0033) already allows record participants, so the app layer is stricter than the database.
- **Fix:** Use the record-access helpers (`assertCrmEntityAccess` / work-item visibility, including `reviewer_id`) instead of the owner-equality checks.
- **Complexity:** Medium · **Dependencies:** none · **Verification:** confirmed by code; not reproduced in UI (no R2 objects exist for CRM records: `files` holds only 23 `hr_confidential` rows)

### P1-004 — Custom roles are only partly effective: 118 hard-coded role checks and role-literal RLS
- **Category:** Dynamic roles / authorization · **Module:** All
- **Expected:** An Admin can create Designer, Developer, Technical Lead and other roles, and their permissions are honoured everywhere.
- **Actual:**
  - `ba/src` contains **118** `actor.role === / !==` style checks. The largest counts are `work-item.service.ts` (24), `transfer.service.ts` (14), `file.service.ts` (14), `deal.service.ts` (7), `leave-policy`, `import`, `hr-onboarding` (5 each). `Fe/src` has 19 more.
  - Migrations contain 68 `app_role() = …` policy and function expressions.
  - By design, custom roles keep `profiles.role` as a template role (`custom-roles.ts` header). So a custom role's rights are capped and shaped by its template role in every one of those checks. RLS ignores custom-role grants entirely (MO-04 in `MANAGER_OPS_AUDIT_2026-12-11.md`).
  - Production has **0** custom roles, so none has ever been exercised.
- **Impact:** Designer, Developer and Tech Lead roles cannot be set up without code changes and still behave predictably. Examples: approval authority in `work-item.service.ts`, and the transfer approver in `transfer.service.ts`.
- **Fix:** Replace role literals with permission checks (`canPerform` / scope), and give RLS a permission-aware helper. Do this module by module, behind tests.
- **Complexity:** High · **Verification:** confirmed by code count; behaviour per role not exercised

### P1-005 — Employees can edit their own HR master data directly through the database API
- **Category:** Security / data integrity · **Module:** Employees, attendance, HR
- **API:** Supabase REST `PATCH /rest/v1/profiles?id=eq.<self>`, using the employee's own session token and the public publishable key
- **Expected:** Only HR or Admin change department, designation, joining date, probation dates, exit date, work schedule and account status.
- **Actual:**
  - Policy `profiles_admin_update` (0005:244) allows any active user to UPDATE their own row, and `authenticated` holds UPDATE on every column.
  - The guard trigger `tg_protect_profile_privilege_fields` protects only role, team, reporting manager, employment status, `must_change_password`, employee code and email.
  - So an employee can change their own `department_id`, `designation`, `joining_date`, `probation_start_date` / `probation_end_date`, `confirmation_date`, `exit_date`, `notice_period_days`, `work_schedule_id`, `employment_type`, `account_status`, `archived_at` and `permission_revision`.
- **Impact:** An employee can change their own work schedule (late or early attendance results), probation and confirmation dates (leave and payroll eligibility), and HR records. None of this needs the app.
- **Fix:** Extend the guard trigger to cover every HR-owned column, or revoke column UPDATE for `authenticated` and expose a narrow self-service RPC for phone and preferred name.
- **Complexity:** Low · **Verification:** confirmed by live policy, column-grant and trigger source; **not exploited** (read-only audit)

### P1-006 — The first-login password change is enforced only in the dashboard layout
- **Category:** Authentication · **Module:** Accounts
- **Expected:** An account with `must_change_password = true` can do nothing until the password is changed.
- **Actual:**
  - The check exists only in `Fe/src/app/(dashboard)/layout.tsx:44` (a redirect).
  - `requireApiContext` (`Fe/src/lib/api-helpers.ts:5`), `requireServiceContext` (`Fe/src/lib/supabase/server.ts:91`, used by every server action) and the 27 API routes do not check `mustChangePassword`.
  - A user on a temporary password can call `/api/search`, `/api/files/*`, `/api/pickers`, `/api/reports/export` and the server actions directly.
  - Production has 4 profiles with `must_change_password = true`.
- **Security impact:** A temporary password, which HR or Admin may know, keeps working for API access.
- **Fix:** Reject `mustChangePassword` actors in `requireApiContext` and `requireServiceContext`, except for `/api/auth/change-password` and logout.
- **Complexity:** Low · **Verification:** confirmed by code; not exercised

---

## 4. P2 — Medium-priority issues

| ID | Category · Module | Issue | Evidence | Fix | Verification |
|---|---|---|---|---|---|
| P2-001 | Security · Auth | Login rate limiting lives in process memory (`ba/src/utils/rate-limit.ts:8`, `new Map()`). It resets on every restart or deploy, is not shared across server instances, and does not cover direct calls to Supabase Auth (`/auth/v1/token`) with the public key. | Code | Shared store (DB table or Redis), and rely on and configure Supabase Auth rate limits | Confirmed by code |
| P2-002 | Security · DB | `anon` (not signed in) may EXECUTE 16 `SECURITY DEFINER` functions, including `generate_employee_code` (advances the employee-code sequence) and `can_access_lead` / `can_access_client` / `is_my_report`. The helpers return nothing useful to `anon`, but `generate_employee_code` can be called repeatedly to burn employee numbers. | Catalog: `has_function_privilege('anon', …)` | `REVOKE EXECUTE … FROM anon, PUBLIC` on all non-public functions | Confirmed privilege; not called |
| P2-003 | Dependencies | `npm audit --omit=dev`: **zod** high (memory exhaustion on oversized constrained collections), **postcss** high (via next; build-time), **next** moderate. | `npm audit` output | Upgrade zod; upgrade next or postcss when patched | Confirmed |
| P2-004 | Functional · HR documents | Users with the `manager` and `ops_manager` roles have `hr_document:read = none` (`matrix.ts:120`), so they cannot download **their own** HR documents (resume, certificates), while SDR, BDM and Sales can (`own`). Payslips and letters are unaffected. | Code | Give `own` to manager and ops_manager | Confirmed by code |
| P2-005 | UX · Comments *(uncommitted)* | The comment box has no @mention picker. `EntityCommentService` accepts `mentionIds`, but the UI never sends them, so the spec's "mention a colleague" works only through the API. Deals, proposals and meetings pages have no comment or reminder panel. | `Fe/src/features/collaboration/comment-panel.tsx` | Add a mention picker using `/api/pickers?kind=employee`, and add panels to deal and proposal drawers | Confirmed by code |

---

## 5. P3 — Low-priority issues

| ID | Issue | Evidence | Verification |
|---|---|---|---|
| P3-001 | Company email `hello@theesperance.com` is hard-coded as a fallback in 6 places, when it should only come from `company_document_settings`. | `Fe/src/features/hr/hr-id-cards-view.tsx:131`, `ba/src/services/hr-id-cards.service.ts:92,316,807,826`, `hr-letters-policies.service.ts:242` | Confirmed |
| P3-002 | Daily report drafts are kept in browser `localStorage` (`eos_daily_update_draft_<user>_<date>`). They are lost on another device, and the draft text stays on shared computers after logout. | `Fe/src/features/performance/daily-updates-view.tsx:14,42,56` | Confirmed |
| P3-003 | `/organization/teams` and `/organization/departments` only redirect to `/teams`. They are registered pages with no nav entry (dead routes). | `Fe/src/app/(dashboard)/organization/*/page.tsx` | Confirmed |

---

## Suspected issues (not confirmed)

| ID | Suspicion | Why it is not confirmed |
|---|---|---|
| S-01 | 3 `profiles` have no `auth.users` row, but only 2 profiles are `account_status = not_created`. One profile may claim an account that does not exist. | Count mismatch only; the individual rows were not inspected, to avoid exposing personal data |
| S-02 | After a client transfer, the previous owner keeps read access to reminders they created (MO-07). | Analysed in 0033 SQL; not exercised |
| S-03 | Restoring an archived lead can collide with the active-only fingerprint unique index (MO-06). | Analysed in SQL; not exercised |
| S-04 | Files possibly orphaned in R2 (objects without `files` rows, or rows marked deleted whose objects remain). 20 of 23 `files` rows are `deleted`. | No R2 credentials in this audit, so bucket contents could not be listed |

---

## 6. UI/UX issue summary
P2-005, P3-002 and P3-003. **The visual audit (light and dark mode, mobile, tablet, every page, spacing, contrast) was not done:** it needs signed-in sessions (§15). No UI issue is claimed beyond those listed.

## 7. Functional issue summary
P1-001 (jobs), P1-003 (file downloads), P2-004 (own HR documents for managers), P2-005 (mentions). CRUD per module was not exercised live.

## 8. Business workflow issue summary
- **Lead → client → deal → proposal → onboarding → project:** the code paths exist. The project stage was added in the uncommitted work and has 8 automated tests. Production has **0 deals, 0 proposals, 0 projects**, so no business record has ever gone past the client stage.
- **Transfers:** receiving a client does not give access to its files (P1-003). Reminder access after a transfer is S-02.
- **Review flow:** reviewers cannot open submitted attachments (P1-003). The Done-before-approval guard holds in both service and database (§2).
- **Reminders:** they work in code, but due reminders are never sent (P1-001).
- Duplication questions from Part 6 (Register Prospect vs Add Lead, Meetings vs Planner, onboarding re-entry) were **not assessed**: they need a walk-through with real screens.

## 9. Security issue summary
P1-002 (test Admin in production), P1-005 (self-edit of HR fields), P1-006 (first-login bypass at API level), P2-001 (rate limiting), P2-002 (anon EXECUTE), P2-003 (dependencies). XSS: `dangerouslySetInnerHTML` is used only for ID-card SVG, which is produced by `id-card-renderer.ts` with `escXml` on employee text, so no issue was found.

## 10. Database and storage issue summary
- **Database:** P1-005 and P2-002. All tables have RLS and policies; migrations 0001–0033 are recorded in `supabase_migrations.schema_migrations`; there are no duplicate profile emails and no auth users without a profile. S-01 and S-03 are open.
- **Storage:** both buckets are private. Download links expire after 900 s by default. Upload validation covers metadata, size per document type and an image-only rule for photos (`file.service.ts:45-87`). There is no malware scanning (only checksum verification and a `quarantined` status). R2 contents were not inspected (S-04).

## 11. Role-by-role summary

| Role | Status | Note |
|---|---|---|
| Admin | Blocked | No signed-in session in this audit. 2 active Admin accounts, one of them a QA account (P1-002) |
| Manager | Blocked | The only other active account (1 manager) is `password_setup_required` |
| Operations Manager | Blocked | No active account |
| HR | Blocked | Only account disabled |
| SDR / BDM / Sales | Blocked | All accounts disabled or `not_created` |
| Designer / Developer / Tech Lead / custom | Blocked / Fail (design) | No custom roles exist; P1-004 |

Automated role tests: `ba` vitest includes RBAC, permission-resolver and dynamic-permission suites, all passing (§13). They run against the in-memory store, **not** against RLS.

## 12. Page-by-page summary
All 63 registered pages call `requirePageAccess` (default deny), checked by source scan. Every nav `href` resolves to an existing page, and every page outside the nav is a detail page, a role dashboard, a redirect or an auth page. **Rendering and behaviour per page: Blocked** (no signed-in session). `/reminders` signed out: Pass (redirects to `/login`).

## 13. Performance and build summary
Measured in this session:

| Check | Result |
|---|---|
| `ba` TypeScript | Pass |
| `Fe` TypeScript | Pass |
| `Fe` ESLint (changed files) | Clean |
| `ba` vitest | 24 files, **201/201 pass** (38 s) |
| `Fe` vitest | 3 files, **16/16 pass** |
| `next build` (production) | Success, compiled in 64 s; `/projects` 166 kB, `/projects/[id]` 171 kB, `/reminders` 146 kB first-load JS |

No page timings, API latencies or query plans were measured (blocked). No performance issue is claimed.

Test-coverage gaps: no RLS tests run with real JWTs, no browser end-to-end tests, no R2 integration test, and no KPI-from-real-events test.

## 14. Duplicate functionality and cleanup
P3-001 and P3-003. The 118 role literals (P1-004) are also the main maintainability risk. No unused files were confirmed: an unused-export scan was not run.

## 15. Unverified or blocked checks

1. **Signed-in browser testing of every page and role.** Production has only 3 active accounts (2 Admins and 1 manager pending password setup), and this audit does not enter passwords. Needs: active synthetic test accounts for each role, with the user signing in.
2. **RLS exercised with non-privileged JWTs.** The policies were read, not executed as users.
3. **End-to-end CRM, HR, payroll, attendance and leave workflows with synthetic data.** No writes were made, so the "Ajay" onboarding and the lead-to-delivery flow were not run.
4. **Cloudflare R2:** bucket listing, orphaned objects, signed-URL behaviour, public-access settings (no credentials).
5. **Payroll and statutory calculations.** Not reviewed against an approved configuration.
6. **KPI formulas against real events.** There is no snapshot data (P1-001).
7. **Page and API performance timings** (dev vs production).
8. **Mobile, tablet and dark-mode layout; accessibility.**
9. **Concurrency and failure recovery** (concurrent approvals and transfers, duplicate imports).
10. **The state of the `admin@theesperance.com` and Nalin accounts.** The audit saw Admin codes and statuses only. Mapping codes to people or emails was not done, to keep personal data out of this report.
11. **Supabase Auth settings** (signup disabled, email confirmation, JWT expiry). These are not readable through SQL and were not opened in the dashboard.

## 16. Recommended remediation order

1. **P1-005** (guard the HR columns on `profiles`) and **P1-006** (first-login gate in API and actions). Both are low effort and close direct security gaps.
2. **P1-002**: decide the owner of the QA Admin and disable it once a named Admin is verified.
3. **P1-001**: configure the scheduler, then confirm `job_execution_history` and `kpi_snapshots` fill up.
4. **P2-002 and P2-003**: revoke anon EXECUTE; upgrade zod.
5. Create active synthetic accounts for each role, then run the blocked checks in §15 (1–3 and 7–8). Expect new findings from this step.
6. **P1-003**: file access by record participation (and reviewer).
7. **P1-004 / MO-04**: replace role literals with permission checks, module by module, with RLS support for custom roles. This must come before any Designer, Developer or Tech Lead role is configured.
8. P2-001, P2-004, P2-005, then the P3 items.
