# Production data cleanup: dry run (2026-12-11)

**Read-only. Nothing has been deleted.** Supabase project `mjnxvswkuijhemzexjxz` ("theesperance.com", Free plan, branch `main`, Production).
Migration history ends at `0039`. Counts were taken with the SQL editor as `postgres`.

## 1. What is classed as synthetic

| Set | Rule | Matches |
|---|---|---|
| Synthetic people | email ends `@esperance.test` or `@esperance.local`, code starts `ESP-QA-`, or the QA review account | **10 profiles**, 7 of which have a sign-in account |
| Synthetic leads | company name starts "ZZ Audit Co" | **5 leads** (ESP-L-000013 to 000017) |
| Synthetic clients | company name starts "ZZ Audit Co" | **5 clients** (ESP-C-000001 to 000005) |
| Synthetic team | "ZZ Audit Test Team" (its manager is ESP-E-0006, a test account) | **1 team**, the only team |

Synthetic profiles: ESP-E-0002, 0003 (SDR, no sign-in), 0004 (Admin, banned), 0006 (Manager), 0007 (HR), 0008 (SDR), 0009 (BDM), 0010 (Sales), 0015 (QA reviewer), ESP-QA-353966-1 (marked *active Admin*, no sign-in).

**Kept (confirmed real):**
- ESP-E-0001: Admin (Nalin)
- ESP-E-0011: Manager (`manager@theesperance.com`)
- Lead ESP-L-000018

## 2. Rows that would be removed with the synthetic set

The delete rule is shown as `c` cascade, `n` set null, `a` no action (the child rows must be deleted first).

| Table | Rows | Why |
|---|---:|---|
| leads | 5 | ZZ Audit leads |
| clients | 5 | ZZ Audit clients |
| client_transfers | 5 | transfers of those clients (`a`) |
| client_requirements | 5 | requirements of those clients (`c`) |
| lead_assignments | 5 | assignments of those leads (`c`) |
| leave_requests | 5 | requested by test people (`c`) |
| leave_balances | 18 | test people's balances (`c`) |
| attendance_records / intervals / breaks | 1 / 4 / 4 | test people (`c`) |
| daily_updates | 1 | test person (`c`) |
| employee_id_cards | 3 | cards issued to ESP-E-0008 (`c`) |
| files | 3 | the PDFs of those 3 ID cards (`a`) |
| employee_private, employee_status_state | 1 / 1 | test people (`c`) |
| notifications | 29 | sent to test people (`c`) |
| work_items | 1 | owned by a test person (`a`) |
| teams | 1 | ZZ Audit Test Team |
| profiles | 10 | the synthetic people |
| auth.users | 7 | their sign-in accounts, removed through the Supabase Auth admin API |

Set to empty rather than deleted:
- `application_settings.updated_by` (1)
- `profiles.reporting_manager_id` (3)
- `teams.manager_id` (1)

**R2 objects to delete: 3.** These are the employee ID-card PDFs under `employees/…` (about 22 KB each). No other file record belongs to a synthetic person.

## 3. Always kept

- `audit_log` (501 rows). Actor IDs stay as recorded, so history keeps its attribution.
- Roles and permissions: `role_permissions` (392).
- Organisation setup: departments (5), designations (13), work locations, schedules and leave types.
- Settings and templates: application and company settings, HR letter templates (23), ID-card templates (2), HR document categories (17), policies (2).
- Business configuration: salary components, payroll statutory rules, KPI definitions (30).
- The service catalogue: 7 categories, 41 services (4 active) and 15 workflow templates.
- Migration history.
- The schema, RLS, functions and triggers. Nothing structural is touched.

## 4. Needs your decision: activity recorded against the real accounts

These rows belong to Nalin or the Manager, so the rule above keeps them. Several look like module testing.

| Data | Rows | Default if you say nothing |
|---|---:|---|
| Payroll period (approved 10 Dec) and its payroll items | 1 + 2 | keep |
| Attendance records / intervals | 3 / 3 | keep |
| Daily updates | 5 | keep |
| Work items (and their activity) | 2 (+4) | keep |
| Leave balances | 6 | keep (configuration) |
| File records already marked *deleted* (avatar 1, documents 19) | 20 | keep (metadata only) |
| Sign-in sessions | 15 | keep (security history) |
| Lead ESP-L-000018 with its activity (1) and services (4) | | keep, confirmed real |

## 5. How the cleanup would run (only after a fresh yes)

1. **Snapshot.** Copy every row listed in section 2, plus the 7 `auth.users` rows, into a new schema `cleanup_backup_20261211`. The app and API can't see that schema. Compare the row counts.
2. **Delete in dependency order, in one transaction.** Children first, then work_items, files, ID cards, transfers, lead_assignments and leave_requests, then clients, leads, the team, and finally profiles. If any count differs from this dry run, the transaction aborts.
3. **Remove the 7 sign-in accounts** through the Supabase Auth admin API, not by editing `auth.users` directly.
4. **Delete the 3 R2 objects** by key, then check the remaining file records and R2 agree.
5. **Integrity checks:**
   - no orphaned profiles or sign-in accounts;
   - no broken references;
   - at least one active Admin who can sign in;
   - no duplicate codes.

   ESP-E numbering is **not** reset, so codes from deleted people are never reused.
6. **Recovery.** Rows can be restored from `cleanup_backup_20261211` with `INSERT … SELECT`. Deleted R2 objects and sign-in accounts can't be restored; both are test-only.

## 7. Executed (2026-12-11), on the user's approval

| Step | Result |
|---|---|
| Rehearsal (rolled back) | Every changed table matched section 2. One extra cascade: 2 `work_item_activity` rows on the deleted test work item. `profiles.team_id` was cleared on 4 rows, all of them synthetic. |
| Snapshot | Schema `cleanup_backup_20261211` with 23 tables (profiles 10, auth_users 7, auth_identities 7, leads 5, clients 5, notifications 29, leave_balances 18 …). anon/authenticated have no access to it. |
| Delete (one transaction, self-checking) | Committed. Row changes are identical to the rehearsal. |
| Sign-in accounts | The 7 test accounts were deleted on the Supabase Users page. Remaining: `nalin@`, `manager@`. |
| R2 | The 3 ID-card PDFs (hr_confidential bucket) were checked for size, deleted, and confirmed gone. 0 objects are left under that folder. |
| Integrity | 0 accounts without a profile; 0 profiles without an account; 1 active Admin who can sign in; 0 duplicate employee, lead or client codes; 0 invalid manager links; 0 active files without an owner; 0 unvalidated foreign keys. The employee-code sequence was left at 20, so codes are not reused. |

**State afterwards:**
- 2 people: ESP-E-0001 Admin and ESP-E-0011 Manager. Neither is on a team, and there are 0 teams.
- 1 lead (ESP-L-000018) and 0 clients.
- Configuration is unchanged.

**Restore** (rows only): `INSERT INTO public.<table> SELECT * FROM cleanup_backup_20261211.<table>`. Restore parents before children: teams, profiles, leads, clients, then the rest. Deleted sign-in accounts and R2 objects can't be brought back.
**Drop the backup** once you're satisfied: `DROP SCHEMA cleanup_backup_20261211 CASCADE;`
