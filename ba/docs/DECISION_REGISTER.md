# EOS V1.1 — Management Decision Register & Implementation Status

## 1. Unresolved Management Decisions (With Configurable Defaults Implemented)
All pending decisions identified in Architecture V1.1 (PDF page 17) and Master Prompt Section 44 are surfaced via `application_settings`, `kpi_definitions`, `services`, and `terms_templates` without hardcoding unapproved business assumptions:

| # | Decision Topic | Implemented Configurable Default | Config Location |
|---|---|---|---|
| 1 | Manager vs Ops Manager hierarchy | Ops oversees all teams; Manager oversees own team/reports | `profiles.reporting_manager_id`, `0005_rls_policies.sql` |
| 2 | Direct vs approval-based client transfers | `require_manager_approval: true` (configurable) | `application_settings['transfer_policy']` |
| 3 | SDR work activity Excel upload parity | `sdr_work_upload_enabled: true` (toggleable) | `application_settings['import_limits']` |
| 4 | BDM & Sales KPI targets | Seeded provisional defaults marked `is_configurable_pending_approval = true` | `kpi_definitions`, `targets` |
| 5 | Manager commercial closure authority | Allowed for team scope; can be restricted in policy | `authorization/index.ts`, RLS |
| 6 | Authentication method | Email + Password only; Admin-controlled employee creation; first-login password change | `application_settings['auth_policy']`, `0007_admin_controlled_auth.sql` |
| 7 | Standard service catalogue & pricing | Seeded 80/20 baseline catalogue in integer paise | `services` table |
| 8 | Terms templates & email acceptance | Seeded MSA `v1.1` template | `terms_templates` table |
| 9 | Working calendar & leave/holidays | Weekdays Mon–Fri default + `working_calendars` overrides | `working_calendars` |
| 10 | Hosting (Vercel Pro vs Cloudflare Workers) | Next.js compatible with both; Vercel Pro recommended default | `Fe/next.config.ts` |

## 2. Conflict Resolved Between PDF V1.1 & Master Prompt
- **Client `current_handler_id` placement**: PDF p.12 notes deriving `clients` handler from `leads` to avoid conflicting ownership, whereas Master Prompt §24 expects `current_handler_id` on both tables with canonical sync. **Resolution**: `leads.current_handler_id` + `leads.team_id` are canonical, and `clients` stores indexed `current_handler_id` + `team_id` synchronized atomically via `trg_leads_sync_client_ownership`.

## 3. Implementation Status & Verification Scope
- **Backend (`ba/`)**: Migrations `0001`–`0006`, `seed.sql`, 19+ modular services, RBAC matrix, R2/Resend/Excel/Supabase integrations, IST scheduled jobs, and 15 Vitest unit tests implemented and verified.
- **Frontend (`Fe/`)**: App Router layout, design tokens, auth flows, 7 role-specific dashboards, CRM leads/clients, 4-step SDR onboarding wizard, transfer center, 5-step Excel import wizard, deals Kanban/table, proposals, 4-step final onboarding, daily updates, KPI performance, reports, HR/recruitment, employees, teams, notifications, audit logs, and settings implemented.
- **Live Infrastructure Pending Credentials**: Live Supabase Postgres migration push, live RLS database integration suite against Postgres, R2 live presign round-trip, and Resend live delivery require environment credentials in `.env.local` (`.env.example` provided).
