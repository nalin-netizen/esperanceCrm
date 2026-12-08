-- ============================================================================
-- Esperance Operating System (EOS V1.1)
-- Migration 0008: Privilege Escalation Guard, Tightened RLS & Query Indexes
-- ============================================================================

-- 1. Trigger preventing non-Admin employees from mutating privileged profile columns
--    even via direct PostgREST table updates (defends against privilege escalation).
CREATE OR REPLACE FUNCTION public.tg_protect_profile_privilege_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
  -- Allow trusted backend service_role or active Admin users
  IF current_user = 'postgres' OR v_jwt_role = 'service_role' OR public.app_role() = 'admin' THEN
    RETURN NEW;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role
     OR NEW.team_id IS DISTINCT FROM OLD.team_id
     OR NEW.reporting_manager_id IS DISTINCT FROM OLD.reporting_manager_id
     OR NEW.employment_status IS DISTINCT FROM OLD.employment_status
     OR NEW.must_change_password IS DISTINCT FROM OLD.must_change_password
     OR NEW.employee_code IS DISTINCT FROM OLD.employee_code
     OR lower(NEW.email) IS DISTINCT FROM lower(OLD.email) THEN
    RAISE EXCEPTION 'Only an Admin may modify role, team, reporting manager, employment status, employee ID, or work email';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_protect_privilege_fields ON public.profiles;
CREATE TRIGGER trg_profiles_protect_privilege_fields
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_protect_profile_privilege_fields();

-- 2. Tighten deals_write WITH CHECK so commercial users cannot reassign deal ownership out of scope
DROP POLICY IF EXISTS deals_write ON public.deals;
CREATE POLICY deals_write ON public.deals FOR ALL
  USING (
    public.app_is_active()
    AND public.app_role() IN ('admin', 'ops_manager', 'manager', 'bdm', 'sales')
    AND (
      public.app_role() IN ('admin', 'ops_manager')
      OR owner_id = auth.uid()
      OR (public.app_role() = 'manager' AND public.can_manage_team(team_id))
    )
  )
  WITH CHECK (
    public.app_is_active()
    AND public.app_role() IN ('admin', 'ops_manager', 'manager', 'bdm', 'sales')
    AND (
      public.app_role() IN ('admin', 'ops_manager')
      OR owner_id = auth.uid()
      OR (public.app_role() = 'manager' AND public.can_manage_team(team_id))
    )
  );

-- 3. Performance & duplicate-lookup indexes
CREATE INDEX IF NOT EXISTS idx_leads_company_lower ON public.leads(lower(trim(company_name)));
CREATE INDEX IF NOT EXISTS idx_transfers_lead_status ON public.client_transfers(lead_id, status);
CREATE INDEX IF NOT EXISTS idx_proposals_client ON public.proposals(client_id, created_at DESC);
