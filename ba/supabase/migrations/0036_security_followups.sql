-- 0036 — Audit follow-ups P2-002 and P2-004 (2026-12-11)
--
-- P2-002: signed-out callers (anon) could run generate_employee_code() over the
-- REST API and advance the employee-number sequence (burning ESP-E numbers).
-- It is the DEFAULT of profiles.employee_code, so every role that inserts
-- profiles keeps EXECUTE. The two trigger functions are revoked too; Postgres
-- does not check EXECUTE when a trigger fires.
-- The read-only RLS helpers (app_role(), can_access_lead(), ...) are left as
-- they are: 227 policies apply to every role and call them, so revoking them
-- from anon would turn signed-out "no rows" answers into errors. They return
-- nothing useful to anon.
--
-- P2-004: managers and ops managers could not open their OWN HR documents
-- (resume, certificates): role_permissions had hr_document:read = none. Other
-- employees already had "own". Only rows still at the original 'none' change,
-- so a scope an Admin set deliberately is kept.

-- P2-002 ----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.generate_employee_code() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_employee_code() TO authenticated, service_role;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN
    GRANT EXECUTE ON FUNCTION public.generate_employee_code() TO supabase_auth_admin;
  END IF;
END $$;

REVOKE EXECUTE ON FUNCTION public.tg_bump_emp_permission_revision() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.tg_bump_role_permission_revision() FROM PUBLIC, anon, authenticated;

-- P2-004 ----------------------------------------------------------------------------
UPDATE public.role_permissions
   SET scope = 'own'
 WHERE action = 'hr_document:read'
   AND role IN ('manager', 'ops_manager')
   AND scope = 'none';
