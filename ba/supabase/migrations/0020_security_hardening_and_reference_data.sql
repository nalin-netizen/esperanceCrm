-- =============================================================================
-- EOS Migration 0020: Security hardening before first remote apply,
--                     plus the configuration rows the app needs to run.
--
--   1. Privileged SECURITY DEFINER RPCs are server-only. Supabase grants
--      EXECUTE on public functions to anon/authenticated by default, so these
--      were callable with the publishable key through /rest/v1/rpc:
--        rpc_revoke_user_sessions   (no caller check: sign out any user)
--        rpc_accept_client_transfer (trusts p_actor_id: impersonation)
--        rpc_activate_client_onboarding (trusts p_actor_id: impersonation)
--        cron_mark_missed_daily_updates (writes rows for every employee)
--      The app only calls them with the server-side secret key (service_role).
--   2. Profile privilege-guard trigger: detect the service role the way modern
--      PostgREST reports it (role switch / request.jwt.claims JSON). The 0008
--      check read the legacy request.jwt.claim.role setting, which PostgREST 10+
--      no longer sets, so server-side profile updates (first-login password
--      change, admin provisioning) would have been rejected.
--   3. Profile INSERT is Admin-only, matching the app permission matrix
--      (user:create = admin). 0005 also allowed HR with no role restriction,
--      which let HR create an 'admin' profile for any auth account.
--   4. Reference configuration (application settings, the ten base V1.1 KPI
--      definitions with the 0019 weights/roles). Previously only in seed.sql,
--      which also holds fictional dev data and must never run remotely.
-- Idempotent: safe to re-run. No data is deleted.
-- =============================================================================

-- 1. Server-only RPCs ----------------------------------------------------------
REVOKE ALL ON FUNCTION public.rpc_revoke_user_sessions(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_accept_client_transfer(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_activate_client_onboarding(UUID, UUID, UUID, TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cron_mark_missed_daily_updates() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.rpc_revoke_user_sessions(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_accept_client_transfer(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_activate_client_onboarding(UUID, UUID, UUID, TEXT, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.cron_mark_missed_daily_updates() TO service_role;

-- Trigger function: never callable directly.
REVOKE ALL ON FUNCTION public.tg_protect_profile_privilege_fields() FROM PUBLIC, anon, authenticated;

-- 2. Profile privilege guard ---------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_protect_profile_privilege_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    ''
  );
BEGIN
  -- session_user/current_user: SECURITY DEFINER changes current_user to the
  -- owner, so the calling role is checked via session-level settings instead.
  IF v_jwt_role = 'service_role'
     OR session_user IN ('postgres', 'supabase_admin')
     AND v_jwt_role NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF public.app_role() = 'admin' AND public.app_is_active() THEN
    RETURN NEW;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role
     OR NEW.team_id IS DISTINCT FROM OLD.team_id
     OR NEW.reporting_manager_id IS DISTINCT FROM OLD.reporting_manager_id
     OR NEW.employment_status IS DISTINCT FROM OLD.employment_status
     OR NEW.must_change_password IS DISTINCT FROM OLD.must_change_password
     OR NEW.employee_code IS DISTINCT FROM OLD.employee_code
     OR lower(NEW.email) IS DISTINCT FROM lower(OLD.email) THEN
    RAISE EXCEPTION 'Only an Admin may modify role, team, reporting manager, employment status, employee ID, or work email'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.tg_protect_profile_privilege_fields() FROM PUBLIC, anon, authenticated;

-- 3. Admin-only profile creation ----------------------------------------------
DROP POLICY IF EXISTS profiles_admin_hr_insert ON public.profiles;
DROP POLICY IF EXISTS profiles_admin_insert ON public.profiles;
CREATE POLICY profiles_admin_insert ON public.profiles FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT public.app_is_active()) AND (SELECT public.app_role()) = 'admin');

-- 4. Reference configuration ---------------------------------------------------
INSERT INTO public.application_settings (key, value, description, is_sensitive)
VALUES
  ('company_profile', '{"name":"Esperance Tech Pvt. Ltd.","timezone":"Asia/Kolkata","currency":"INR"}'::jsonb, 'Company metadata and locale', false),
  ('transfer_policy', '{"require_manager_approval":true,"allow_direct_sdr_transfer":false,"allow_admin_ops_override":true}'::jsonb, 'Client transfer approval policy (V1.1 provisional default)', false),
  ('import_limits', '{"max_file_size_mb":15,"max_rows_per_batch":5000,"sdr_work_upload_enabled":true}'::jsonb, 'Spreadsheet upload limits and SDR parity flag', false),
  ('reporting_schedule', '{"reminder_ist":"18:00","deadline_ist":"19:00","escalation_ist":"21:00","snapshot_ist":"23:00"}'::jsonb, 'Daily reporting and KPI cron schedule in IST', false),
  ('auth_policy', '{"method":"email_password_only","public_signup_enabled":false,"magic_link_enabled":false,"require_first_login_password_change":true}'::jsonb, 'Admin-controlled email and password authentication policy', false)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.kpi_definitions
  (code, name, description, applicable_role, applicable_roles, period, unit, default_target, red_threshold, green_threshold,
   is_configurable_pending_approval, direction, weight, category)
VALUES
  ('sdr_daily_calls', 'SDR Daily Calls', 'Completed outbound calls per working day', 'sdr', ARRAY['sdr']::public.app_role[], 'daily', 'count', 50, 35, 50, false, 'higher_is_better', 0, 'activity'),
  ('sdr_monthly_meetings', 'SDR Monthly Meetings Set', 'Qualified meetings scheduled per month', 'sdr', ARRAY['sdr']::public.app_role[], 'monthly', 'count', 20, 15, 20, false, 'higher_is_better', 20, 'outcome'),
  ('sdr_monthly_hot_leads', 'Qualified Leads', 'Unique qualified Hot leads generated per month', 'sdr', ARRAY['sdr']::public.app_role[], 'monthly', 'count', 15, 10, 15, true, 'higher_is_better', 30, 'quality'),
  ('sdr_monthly_accepted_transfers', 'SDR Accepted Transfers', 'Client transfers accepted by Manager/BDM/Sales', 'sdr', ARRAY['sdr']::public.app_role[], 'monthly', 'count', 12, 8, 12, true, 'higher_is_better', 0, 'activity'),
  ('bdm_monthly_meetings', 'BDM Meetings Attended', 'Client meetings completed per month', 'bdm', ARRAY['bdm']::public.app_role[], 'monthly', 'count', 20, 12, 20, true, 'higher_is_better', 20, 'activity'),
  ('bdm_monthly_proposals', 'BDM Proposals Sent', 'Commercial proposals sent per month', 'bdm', ARRAY['bdm']::public.app_role[], 'monthly', 'count', 12, 8, 12, true, 'higher_is_better', 20, 'activity'),
  ('bdm_monthly_deals_won', 'BDM Deals Won', 'Closed-won deals per month', 'bdm', ARRAY['bdm']::public.app_role[], 'monthly', 'count', 4, 2, 4, true, 'higher_is_better', 25, 'outcome'),
  ('bdm_monthly_won_value', 'BDM Won Value (INR Paise)', 'Total won deal value in paise per month', 'bdm', ARRAY['bdm']::public.app_role[], 'monthly', 'paise', 150000000, 80000000, 150000000, true, 'higher_is_better', 25, 'outcome'),
  ('sales_daily_calls', 'Sales Daily Calls', 'Validated logged and imported calls per day', 'sales', ARRAY['sales']::public.app_role[], 'daily', 'count', 30, 20, 30, true, 'higher_is_better', 25, 'activity'),
  ('sales_monthly_deals_won', 'Sales Monthly Deals Won', 'Closed-won deals per month', 'sales', ARRAY['sales']::public.app_role[], 'monthly', 'count', 5, 3, 5, true, 'higher_is_better', 35, 'outcome')
ON CONFLICT (code) DO NOTHING;

-- Environments where seed.sql inserted these rows after 0019 ran: apply the
-- 0019 defaults only where they are still unset (Admin edits are kept).
UPDATE public.kpi_definitions SET applicable_roles = ARRAY[applicable_role] WHERE applicable_roles = '{}';
UPDATE public.kpi_definitions SET weight = 30, category = 'quality', name = 'Qualified Leads' WHERE code = 'sdr_monthly_hot_leads' AND weight = 0;
UPDATE public.kpi_definitions SET weight = 20, category = 'outcome' WHERE code = 'sdr_monthly_meetings' AND weight = 0;
UPDATE public.kpi_definitions SET weight = 20 WHERE code IN ('bdm_monthly_meetings', 'bdm_monthly_proposals') AND weight = 0;
UPDATE public.kpi_definitions SET weight = 25, category = 'outcome' WHERE code IN ('bdm_monthly_deals_won', 'bdm_monthly_won_value') AND weight = 0;
UPDATE public.kpi_definitions SET weight = 25 WHERE code = 'sales_daily_calls' AND weight = 0;
UPDATE public.kpi_definitions SET weight = 35, category = 'outcome' WHERE code = 'sales_monthly_deals_won' AND weight = 0;
