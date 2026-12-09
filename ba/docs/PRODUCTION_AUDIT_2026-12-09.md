# EOS Production Readiness Audit — 2026-12-09

Only checks that were actually executed are marked as passing. Code-inspection results are labelled as such.

## Environment
- Supabase project `mjnxvswkuijhemzexjxz` is the **production** project (CLI-linked). No staging project exists, so live tests used isolated, labelled test accounts and records only.
- Migrations 0001–0026 are applied remotely. 0026 was applied in this audit with owner approval.

## Verified results
| Check | Result |
|---|---|
| Backend typecheck (`ba`, tsc) | Pass |
| Backend unit tests (`ba`, vitest) | 149/149 pass after all fixes |
| Frontend lint (`Fe`, eslint) | Pass (baseline) |
| Frontend unit tests (`Fe`, vitest) | 13/13 pass (baseline) |
| Frontend typecheck (`Fe`, tsc) | Only TS6053 errors from stale generated `.next/types/**`; no source errors |
| Frontend production build | **Not verified**: `Fe/node_modules` is broken (see Blockers) |
| Live schema: all 96 migration tables exist | Pass |
| Supabase Auth: public sign-up disabled, email/password only | Pass (settings endpoint + a sign-up attempt rejected) |
| Cloudflare R2 round-trip (put, head, signed GET + SHA-256, unsigned denied, expired URL denied, delete) | Pass; probe object removed |
| Protected API routes use `requireApiContext`; cron uses a timing-safe secret and fails closed | Pass (code inspection) |
| Last-admin trigger installed and enabled on production | Pass (read-only `pg_trigger` query). Its blocking path was **not** exercised live (it would have meant touching the only Admin row). |
| **Live seven-role regression** (`ba/scripts/live-role-regression.mts`) | **105/105 pass** |

### Live seven-role regression coverage (real services, real RLS, production DB)
- **Auth**: all 7 roles sign in, resolve the correct role and land on their own `/…/dashboard`; wrong password rejected; public sign-up rejected; a deactivated account cannot sign in ("User is banned").
- **RLS cross-employee**: SDR, BDM, Sales, Manager and Ops cannot read others' `employee_private`, `employee_compensation`, `payslips` or Nalin's files; SDR, BDM, Sales and Manager cannot read `audit_log` (Ops has `limited` by design); Admin and HR can read the directory; Admin can read the audit log; SDR cannot read Sales' attendance; the Manager can read team attendance.
- **Privilege escalation**: SDR cannot promote self (DB trigger), edit `role_permissions`, insert permission overrides (RLS) or call payroll/permission services; Manager has no salary access; HR cannot grant overrides.
- **CRM**: SDR creates a lead (persisted with SDR as generator and handler, team set); duplicate rejected; update; own detail; Manager (team) and Ops can read; BDM, Sales and HR cannot read; Sales cannot edit.
- **Prospect to transfer**: SDR registers a prospect and a client row is created; transfer goes to `pending_approval`; Sales cannot approve; Manager approves; a non-recipient cannot accept; BDM accepts; lead and client ownership move to BDM; original SDR attribution kept; BDM is notified and can then read the lead.
- **Leave**: apply; overlap rejected; a peer and the requester cannot approve; Manager approves; status persisted.
- **Attendance**: check-in, double check-in rejected, break start/end, check-out, today summary.
- **Dynamic permissions**: Admin `deny` override on Sales `lead:create` takes effect on the next request and the backend rejects the action; the `inherit` restore works.
- **HR, ID card, R2**: SDR cannot generate; HR generates a PDF into R2 with `hr_confidential` metadata owned by the employee; the owner downloads it via a short-lived R2 signed URL with a matching SHA-256; BDM is denied; public QR verification resolves; HR revokes.

## Accounts
- One real Auth user: `nalin@theesperance.com`, `ESP-E-0001`, **admin**, active (the only active Admin).
- `admin@theesperance.com` does not exist yet. Owner decision: the owner creates it in EOS (Employees → Add Employee, role Admin) while signed in as Nalin.
- Owner decision: after the new Admin has signed in successfully, Nalin's role becomes **Manager** (Employees → Nalin → role). The 0026 guard prevents doing this in the wrong order.
- Temporary audit accounts `eos-audit-*@esperance.test` (7 roles, "ZZ Audit Test …") and team `ZZ-AUDIT` remain as **inactive, banned** records. They used 7 employee codes. All test business records are archived, cancelled or revoked.
- Two older orphan test profiles (`ESP-E-0002/0003`, no Auth user) are left in place (deletion not approved). `profiles.id` has no FK to `auth.users`.

## Fixes made
| Sev | Issue | Fix | Files |
|---|---|---|---|
| P0 | No DB-level guarantee that an active Admin remains; only self-demotion was blocked in one service | `trg_profiles_keep_active_admin` (advisory-locked) on role/status update and delete; mapped to `LAST_ADMIN` 409 | `supabase/migrations/0026_last_active_admin_guard.sql`, `src/services/base.ts` |
| P0 | Offboarding `complete_exit` marked the resignation completed before the profile update, ignored that update's error, then banned the Auth user anyway; an Admin could complete their own exit | Profile deactivated first with an error check, then resignation and ban; self-exit blocked; `approve_notice` profile update error now checked | `src/services/hr-lifecycle.service.ts` |
| P1 | With no R2 or Supabase Storage configured, generated payslips, letters and ID cards were recorded as `verified` files with no stored object (silent 404s) | Throws `STORAGE_UNCONFIGURED` (503) when Supabase is live and no storage is configured | `src/integrations/hr-storage.ts` |
| P2 | Records hidden by RLS or missing returned `DATABASE_ERROR` / HTTP 500 instead of 404 | `PGRST116` mapped to `NOT_FOUND` 404 | `src/services/base.ts` |
| — | No live end-to-end role test existed (all transfer/workflow tests use mocks) | Added a repeatable live regression script | `scripts/live-role-regression.mts` |

## Blockers and open items
1. **`Fe/node_modules` is broken.** During the audit `next/dist/shared/lib/image-config.js` contained binary machine code; shortly after, `next` and most packages disappeared (39 entries left) while no install process was running. A Windows KMS activator service (`Service_KMS.exe`) is running on this machine. Recommended: run a full malware scan, then reinstall with `npm ci --prefix Fe` (lockfile). UI checks, the production build, the per-page matrix, responsive and dark-mode checks, and performance measurements stay unverified until then.
2. Create `admin@theesperance.com`, then change Nalin to Manager (see Accounts).
3. Areas **not** live-tested yet: payroll calculation and payslip publication (avoided: it would create real payroll periods on production), proposals and deals, operations handovers, Board and Planner, imports, reports and exports, recruitment, letters, offboarding end to end, notifications and cron, realtime.
4. Statutory payroll rules, KPI targets and leave entitlements are seeded defaults marked pending approval (see `DECISION_REGISTER.md`). They need management and legal sign-off.
5. `CRON_SECRET` and `RESEND_API_KEY` are not set locally; confirm they are set on Render.

## How to re-run the live regression
Reactivate (or recreate) the audit accounts, write their credentials to a local JSON file outside the repo (`{ users: { <role>: { id, email, password } }, teamId }`), then:
```
$env:EOS_ENV_FILE="D:/Esperance/Fe/.env.local"; $env:EOS_ROLE_ACCOUNTS="<path>"; npx tsx --tsconfig ba/tsconfig.json ba/scripts/live-role-regression.mts
```
