# EOS Manager Operations / CRM Audit — 2026-12-11

Scope this pass: baseline checks, review of the unapplied draft migration `0033_crm_sales_ops_consolidation.sql`
(projects, CRM entity comments, reminders, CRM attachments, transfer/onboarding RPC upgrades), and carry-over
items from `RBAC_AUDIT_2026-12-10.md`.

## Baseline (before changes)

| Check | Result |
|---|---|
| `ba` typecheck (`tsc --noEmit`) | pass |
| `ba` tests (vitest) | 23 files, 193 tests, all pass |
| `Fe` typecheck | pass |
| `Fe` ESLint | pass, no findings |
| `Fe` tests | 3 files, 16 tests, all pass |

## Issue register

| ID | Sev | Status | Where | Issue | Fix |
|---|---|---|---|---|---|
| MO-01 | P0 | Fixed, applied 2026-12-11 | `0033` §6 `v_client_attribution` | The draft replaced the view without its row filter. The view runs with owner rights, so every signed-in user (HR and SDR included) would have read every client's code, name, handlers and onboarding state. The draft also renamed `client_id` to `id`, which would break `client.service.ts` and `record-ref.service.ts` or make the migration fail. | Removed the view replacement; the 0005 view stays. |
| MO-02 | P0 | Fixed, applied 2026-12-11 | `0033` §4 `files_select` | Transfer supporting files were readable by **any** user with the `manager` role, across teams. | Limited to the two transfer parties and their own managers (`is_my_report`). |
| MO-03 | P1 | Fixed, applied 2026-12-11 | `0033` §2 `entity_comments_update` | No `WITH CHECK`: an author could re-point a comment at a record they cannot access, and an Admin could rewrite another user's comment text. | Added `WITH CHECK can_access_crm_entity(...)` and a trigger that keeps author, target and created_at immutable and allows only the author to change the text. |
| MO-08 | P2 | Fixed, applied 2026-12-11 | `0033` §6 onboarding RPC | The draft renamed the audit action `client.onboarding_activated` to `onboarding.activated` and dropped `before_data`, which breaks audit history continuity. | Original action name and before/after data restored. |
| MO-04 | P1 | Open | `0033` + all earlier RLS | Carry-over RB-05: RLS still uses `app_role() IN (...)`. 0033 adds 8 more such checks, so custom roles keep their template role's database access. | Needs custom roles in tables and policies rewritten to an effective-scope function. Separate migration. |
| MO-05 | P1 | Built, not yet verified signed in | backend / UI | Services `EntityCommentService`, `ReminderService`, `ProjectService` (+ `crm-access.ts`), server actions, `/reminders`, `/projects`, `/projects/[id]`, and comments/reminders on lead and client pages. Due reminders are sent by job `reminders_due_dispatch`. | Verify each role signed in. Schedule `POST /api/cron/reminders_due_dispatch` every 5 minutes (no scheduler in repo). |
| MO-06 | P2 | Open | `0033` §5 | The lead duplicate index becomes active-only. Restoring an archived lead whose duplicate is active will hit the unique index. The restore path must check this and return a clear error. | Handle in `LeadService.restore`. |
| MO-07 | P2 | Open | `0033` §6 transfer RPC | After a transfer, reminders move to the new owner, but `created_by` stays the previous owner, so that person can still read them. Reminders hold only title and notes. | Decide whether creators keep access after a transfer. |

## Applied to production — 2026-12-11

0033 was run in the Supabase SQL editor (project `mjnxvswkuijhemzexjxz`). The editor content was checked against the local file
(30,938 chars, sha256 `fb4fb46b…8b60`) before running, and the run returned "Success". Supabase's generic
"destructive operations" warning came up because of `DROP POLICY/TRIGGER/INDEX/CONSTRAINT IF EXISTS`, and every one of those objects
is recreated in the same file. It was recorded in `supabase_migrations.schema_migrations` as `0033 crm_sales_ops_consolidation`.

Live catalog check after the run:
- `projects`, `entity_comments`, `reminders` exist with RLS enabled, with 10 policies across them.
- The triggers `trg_entity_comments_immutable`, `trg_entity_comments_updated_at`, `trg_projects_updated_at`, `trg_reminders_updated_at` exist.
- `work_items.project_id` exists.
- `files_select` contains the narrowed transfer-file clause (`is_my_report(t.from_handler_id)`).
- `rpc_accept_client_transfer` and `rpc_activate_client_onboarding` are still NOT executable by `authenticated` (service role only).
- `v_client_attribution` still has its 0005 definition, with the `client_id` column.

## Not verified

Policies have not yet been exercised with non-privileged user identities.

## Collaboration build — 2026-12-11

- Permissions: new actions `project:read` (admin/ops all, manager team, HR/SDR/BDM/Sales own) and `project:manage` (admin/ops all, manager team). Pages registered: `/reminders` (everyone), `/projects`, `/projects/[id]` (`project:read`). Nav: Workspace → Reminders; Business → Operations → Projects.
- Services check record access themselves (the local test store has no RLS); RLS from 0033 is the second layer in production.
- Project work is created as work items with `project_id`, so it appears on the assignee's board/planner and uses the existing review flow. A project cannot be delivered or completed while any task is open, submitted or has changes requested.
- Checks run: `ba` tsc pass; `ba` vitest 24 files / 201 tests pass (incl. 8 new in `tests/crm_collaboration.test.ts`); `Fe` tsc pass; `Fe` eslint clean on changed files; `Fe` vitest 16 pass; `next build` succeeds.
- Browser: signed-out visit to `/reminders` redirects to `/login`. Signed-in, per-role checks are still to do.
- Not built: @mention picker in the comment box (the service accepts `mentionIds`; the UI does not send them yet); comments on deals/proposals pages; reminders on meetings.
