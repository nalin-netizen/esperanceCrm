-- ============================================================================
-- Esperance Operating System (EOS V1.1)
-- Migration 0007: Admin-Controlled Employee Provisioning & Session Revocation
-- ============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS department TEXT,
  ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;

COMMENT ON COLUMN public.profiles.must_change_password IS
  'Requires employee to replace Admin-issued temporary password upon first login or Admin password reset.';

-- Disable invitation writes in favor of exclusive Admin-controlled provisioning
DROP POLICY IF EXISTS invitations_write ON public.user_invitations;

-- Revokes active Supabase Auth sessions for an employee (Admin-only server RPC)
CREATE OR REPLACE FUNCTION public.rpc_revoke_user_sessions(p_user_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_deleted INTEGER := 0;
BEGIN
  IF to_regclass('auth.sessions') IS NOT NULL THEN
    DELETE FROM auth.sessions WHERE user_id = p_user_id;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
  END IF;
  RETURN v_deleted;
END;
$$;
