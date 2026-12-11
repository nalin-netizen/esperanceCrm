-- 0034 — Guard HR-owned profile columns (audit P1-005, 2026-12-11)
--
-- profiles_admin_update lets every active user UPDATE their own row, and
-- tg_protect_profile_privilege_fields only protected role / team / manager /
-- employment status / must_change_password / employee code / email. An
-- employee could therefore change their own work schedule, probation and
-- confirmation dates, department, designation, exit date, account status or
-- archive flag straight through the REST API.
--
-- After this migration:
--   * service role and database owner      -> unrestricted (unchanged)
--   * active Admin                         -> unrestricted (unchanged)
--   * active HR, on ANOTHER employee's row -> may change HR-owned columns,
--                                             still not the privilege columns
--   * everyone else (incl. HR on own row)  -> only self-service columns
--                                             (full_name, preferred_name, phone,
--                                             avatar_file_id, avatar_file_key)
-- updated_at is maintained by tg_set_updated_at and is not checked.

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
  v_hr_on_other BOOLEAN;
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

  -- 1. Privilege columns: Admin only (unchanged rule).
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

  -- 2. HR-owned columns: active HR on someone else's record only.
  v_hr_on_other := public.app_role() = 'hr'
                   AND public.app_is_active()
                   AND OLD.id IS DISTINCT FROM auth.uid();

  IF NOT v_hr_on_other AND (
        NEW.id IS DISTINCT FROM OLD.id
     OR NEW.department IS DISTINCT FROM OLD.department
     OR NEW.department_id IS DISTINCT FROM OLD.department_id
     OR NEW.designation IS DISTINCT FROM OLD.designation
     OR NEW.employment_type IS DISTINCT FROM OLD.employment_type
     OR NEW.joining_date IS DISTINCT FROM OLD.joining_date
     OR NEW.probation_start_date IS DISTINCT FROM OLD.probation_start_date
     OR NEW.probation_end_date IS DISTINCT FROM OLD.probation_end_date
     OR NEW.confirmation_date IS DISTINCT FROM OLD.confirmation_date
     OR NEW.notice_period_days IS DISTINCT FROM OLD.notice_period_days
     OR NEW.exit_date IS DISTINCT FROM OLD.exit_date
     OR NEW.work_schedule_id IS DISTINCT FROM OLD.work_schedule_id
     OR NEW.work_location_base IS DISTINCT FROM OLD.work_location_base
     OR NEW.account_status IS DISTINCT FROM OLD.account_status
     OR NEW.activated_at IS DISTINCT FROM OLD.activated_at
     OR NEW.deactivated_at IS DISTINCT FROM OLD.deactivated_at
     OR NEW.archived_at IS DISTINCT FROM OLD.archived_at
     OR NEW.archived_by IS DISTINCT FROM OLD.archived_by
     OR NEW.archive_reason IS DISTINCT FROM OLD.archive_reason
     OR NEW.password_changed_at IS DISTINCT FROM OLD.password_changed_at
     OR NEW.permission_revision IS DISTINCT FROM OLD.permission_revision
     OR NEW.invited_by IS DISTINCT FROM OLD.invited_by
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
  ) THEN
    RAISE EXCEPTION 'Only HR or an Admin may change employment details, schedule, dates or account status on an employee record'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.tg_protect_profile_privilege_fields() FROM PUBLIC, anon, authenticated;

-- The trigger already exists (0008/0020); make sure it is attached BEFORE UPDATE.
DROP TRIGGER IF EXISTS trg_profiles_protect_privilege_fields ON public.profiles;
CREATE TRIGGER trg_profiles_protect_privilege_fields
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_protect_profile_privilege_fields();
