# Esperance Operating System (EOS V1.1) — System Architecture, Security & Operations

## 1. Architecture Overview
EOS V1.1 is structured as a **modular monolith** split cleanly across two workspace packages:
- `ba/` (`@esperance/ba`): Backend business services, centralized RBAC authorization, Zod validation, repository queries, Supabase SQL migrations, RLS policies, Cloudflare R2 storage signing, Resend + React Email templates, Excel/CSV ingestion engine, IST cron job handlers, and backend unit/integration tests.
- `Fe/` (`@esperance/fe`): Next.js 15 App Router frontend, semantic design system, role-specific dashboards, Server Actions, API Route Handlers, and UI tests.

At runtime, Next.js executes as a single deployable server process (`Fe`) that imports `@esperance/ba` directly in Server Components, Server Actions, and Route Handlers—avoiding microservices overhead while maintaining strict backend/frontend code separation.

## 2. Three-Layer Security Model
1. **Frontend Navigation & UI Guards**: `getAuthorizedNavigation` hides unauthorized routes by role.
2. **Server-Side Authorization**: Every service method in `ba/src/services/` calls `requirePermission(actor, action)` and `assertActiveActor(actor)` using the live database `profiles` record (never trusting browser-supplied role or user IDs).
3. **PostgreSQL Row Level Security (RLS)**: Enabled on all 37 business tables (`0005_rls_policies.sql`) using non-recursive `SECURITY DEFINER` helper functions (`app_role()`, `app_team_id()`, `app_is_active()`, `is_my_report()`, `can_access_lead()`, `can_access_client()`, `can_approve_transfer()`, `can_access_employee_document()`).

### Data Isolation Highlights
- **HR Private Data**: `employee_private` (CTC in paise, bank details, PAN, emergency contacts) is accessible **only** to `hr` and `admin`.
- **Previous Handler Restriction**: After transfer acceptance, `leads` and `clients` switch `current_handler_id` atomically; `sdr` and previous handlers retain limited status visibility only via `v_client_attribution` without commercial deals, proposals, or terms.
- **CSV Formula Injection Protection**: All exported CSV cells pass through `sanitizeCsvCell()` (`=`, `+`, `-`, `@`, `\t`, `\r` prefixed with `'`).
- **Private R2 Storage**: All files reside in private buckets (`R2_PRIVATE_BUCKET` and `R2_HR_BUCKET`) accessed via 5-minute (`300s`) presigned URLs.

## 3. API & Route Handler Contracts (`Fe/src/app/api/`)
- `POST /api/auth/login` — Rate-limited email/password login (generic errors, disabled-account check, first-login `/change-password` redirect).
- `POST /api/auth/change-password` — Mandatory temporary password replacement for authenticated employees.
- `GET /api/health` — Service & integration readiness status.
- `GET /api/search?q=` — Permission-scoped global search across leads, clients, deals, employees.
- `POST /api/files/presign` — Server-validated R2 presigned PUT URL generation.
- `GET /api/files/download?fileId=` — Authorized 5-minute presigned GET URL + HR audit log.
- `POST /api/imports/preview` — Parse XLS/XLSX/CSV, normalize phones/emails, detect duplicates, stage rows.
- `POST /api/imports/commit` — Transactional idempotent batch commit for `lead_import` or `activity_import`.
- `GET /api/imports/[id]/errors?mode=` — Formula-safe CSV error report download.
- `POST /api/transfers/[id]/action` — `approve`, `accept` (via `rpc_accept_client_transfer`), `reject`, `cancel`.
- `POST /api/onboarding` — 4-step commercial activation (`rpc_activate_client_onboarding`) & delivery acknowledgement.
- `GET /api/reports/export?type=` — Permission-scoped CSV report export.
- `POST /api/cron/[job]` — `CRON_SECRET`-authenticated IST scheduled job runner.

## 4. Deployment & Backup/Recovery Strategy
- **Environments**: Separate `development`, `staging`, and `production` Supabase projects and R2 buckets.
- **CI Pipeline**: `npm run typecheck && npm test` in `ba/`, followed by `npm run typecheck && npm run lint && npm test && npm run build` in `Fe/`.
- **Database Backups**: Production requires Supabase Pro Point-in-Time Recovery (PITR) + daily automated snapshots (minimum 30-day retention) with quarterly restore verification in staging before live employee/client onboarding.
