-- ============================================================================
-- Esperance Operating System (EOS)
-- Migration 0026: Guarantee at least one active Admin always remains.
--
-- The service layer already blocks an Admin from demoting or deactivating
-- their own account, but nothing at the database layer prevented the final
-- active Admin from being demoted, deactivated, exited or deleted through any
-- other path (HR exit flow, service-role scripts, direct SQL, account
-- migrations). Losing the last Admin locks the organization out of user,
-- role and permission management, so this is enforced here for every caller.
--
-- Rollback: DROP TRIGGER trg_profiles_keep_active_admin ON public.profiles;
--           DROP FUNCTION public.tg_profiles_keep_active_admin();
-- ============================================================================

CREATE OR REPLACE FUNCTION public.tg_profiles_keep_active_admin()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_was_active_admin BOOLEAN :=
    OLD.role = 'admin' AND OLD.employment_status IN ('active', 'on_notice');
  v_still_active_admin BOOLEAN := false;
  v_remaining INTEGER;
BEGIN
  IF NOT v_was_active_admin THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'UPDATE' THEN
    v_still_active_admin := NEW.role = 'admin' AND NEW.employment_status IN ('active', 'on_notice');
  END IF;

  IF v_still_active_admin THEN
    RETURN NEW;
  END IF;

  -- Serialize concurrent demotions so two Admins cannot demote each other at once.
  PERFORM pg_advisory_xact_lock(hashtext('eos_last_active_admin_guard'));

  SELECT count(*) INTO v_remaining
  FROM public.profiles
  WHERE role = 'admin'
    AND employment_status IN ('active', 'on_notice')
    AND id <> OLD.id;

  IF v_remaining = 0 THEN
    RAISE EXCEPTION 'At least one active Admin account must remain. Provision and verify another Admin before removing this one.'
      USING ERRCODE = '23514';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE ALL ON FUNCTION public.tg_profiles_keep_active_admin() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_profiles_keep_active_admin ON public.profiles;
CREATE TRIGGER trg_profiles_keep_active_admin
  BEFORE UPDATE OF role, employment_status OR DELETE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_profiles_keep_active_admin();
