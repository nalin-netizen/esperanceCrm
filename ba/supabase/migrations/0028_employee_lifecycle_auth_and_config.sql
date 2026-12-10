-- ============================================================================
-- Esperance Operating System (EOS V1.1)
-- Migration 0028: Employee Account Status, Archive Lifecycle, Designations & Sync
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Profiles: Explicit Account Status & Soft-Archive Lifecycle Columns
-- ----------------------------------------------------------------------------

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'active'
    CHECK (account_status IN (
      'not_created',
      'pending_activation',
      'active',
      'password_setup_required',
      'suspended',
      'disabled',
      'revoked'
    )),
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS archived_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS archive_reason TEXT;

-- Backfill account_status cleanly from existing live employment/auth state
UPDATE public.profiles p
SET account_status = CASE
  WHEN p.archived_at IS NOT NULL THEN 'disabled'
  WHEN p.employment_status IN ('inactive', 'exited') THEN 'disabled'
  WHEN p.employment_status = 'invited' THEN 'pending_activation'
  WHEN p.must_change_password = true THEN 'password_setup_required'
  ELSE 'active'
END;

DO $$
BEGIN
  IF to_regclass('auth.users') IS NOT NULL THEN
    UPDATE public.profiles p
    SET account_status = 'not_created'
    WHERE NOT EXISTS (
      SELECT 1 FROM auth.users u WHERE u.id = p.id
    )
      AND p.account_status <> 'not_created';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_profiles_account_status ON public.profiles(account_status);
CREATE INDEX IF NOT EXISTS idx_profiles_archived_at ON public.profiles(archived_at) WHERE archived_at IS NULL;

-- ----------------------------------------------------------------------------
-- 2. Harden app_is_active() and tg_profiles_keep_active_admin() with Archive & Account Status
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.app_is_active()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT
        employment_status IN ('active', 'on_notice')
        AND archived_at IS NULL
        AND account_status IN ('active', 'password_setup_required')
      FROM public.profiles
      WHERE id = auth.uid()
    ),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.tg_profiles_keep_active_admin()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_was_active_admin BOOLEAN :=
    OLD.role = 'admin'
    AND OLD.employment_status IN ('active', 'on_notice')
    AND OLD.archived_at IS NULL
    AND OLD.account_status IN ('active', 'password_setup_required');
  v_still_active_admin BOOLEAN := false;
  v_remaining INTEGER;
BEGIN
  IF NOT v_was_active_admin THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'UPDATE' THEN
    v_still_active_admin :=
      NEW.role = 'admin'
      AND NEW.employment_status IN ('active', 'on_notice')
      AND NEW.archived_at IS NULL
      AND NEW.account_status IN ('active', 'password_setup_required');
  END IF;

  IF v_still_active_admin THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('eos_last_active_admin_guard'));

  SELECT count(*) INTO v_remaining
  FROM public.profiles
  WHERE role = 'admin'
    AND employment_status IN ('active', 'on_notice')
    AND archived_at IS NULL
    AND account_status IN ('active', 'password_setup_required')
    AND id <> OLD.id;

  IF v_remaining = 0 THEN
    RAISE EXCEPTION 'At least one active Admin account must remain. Provision and verify another Admin before removing this one.'
      USING ERRCODE = '23514';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE ALL ON FUNCTION public.tg_profiles_keep_active_admin() FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. Designations Reference Table (Supabase-backed dynamic dropdown options)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.designations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL UNIQUE,
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_designations_department ON public.designations(department_id);
CREATE INDEX IF NOT EXISTS idx_designations_active ON public.designations(is_active);

DROP TRIGGER IF EXISTS trg_designations_updated_at ON public.designations;
CREATE TRIGGER trg_designations_updated_at
  BEFORE UPDATE ON public.designations
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

ALTER TABLE public.designations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS designations_select ON public.designations;
CREATE POLICY designations_select ON public.designations FOR SELECT
  USING ((select public.app_is_active()));

DROP POLICY IF EXISTS designations_write ON public.designations;
CREATE POLICY designations_write ON public.designations FOR ALL
  USING ((select public.app_is_active()) AND ((select public.app_role()) = 'admin' OR (select public.app_role()) = 'hr'))
  WITH CHECK ((select public.app_is_active()) AND ((select public.app_role()) = 'admin' OR (select public.app_role()) = 'hr'));

-- Seed default Esperance designations safely (preserving existing data)
INSERT INTO public.designations (name, code, description)
VALUES
  ('Platform Administrator', 'DES-ADMIN', 'System governance and enterprise administration'),
  ('Operations Manager', 'DES-OPSMGR', 'Client operations, onboarding, and delivery leadership'),
  ('Sales Team Manager', 'DES-MGR', 'Sales team management and quota coaching'),
  ('HR Manager', 'DES-HRMGR', 'Human resources, compliance, and payroll administration'),
  ('Senior SDR', 'DES-SRSDR', 'Senior outbound prospecting and qualification'),
  ('Sales Development Representative', 'DES-SDR', 'Outbound lead generation and qualification'),
  ('Business Development Manager', 'DES-BDM', 'Commercial pitching, proposals, and deal closing'),
  ('Account Executive', 'DES-AE', 'End-to-end commercial account closing'),
  ('Operations Executive', 'DES-OPSEX', 'Client onboarding and delivery execution'),
  ('Software Engineer', 'DES-SWE', 'Engineering and technology delivery')
ON CONFLICT (code) DO NOTHING;

-- Backfill any distinct custom designations already stored on profiles so dropdowns always preserve live records
INSERT INTO public.designations (name, code, description)
SELECT DISTINCT
  trim(p.designation) AS name,
  'DES-' || upper(regexp_replace(left(trim(p.designation), 18), '[^A-Za-z0-9]+', '', 'g')) || '-' || substr(md5(lower(trim(p.designation))), 1, 4) AS code,
  'Synced from existing employee profile'
FROM public.profiles p
WHERE p.designation IS NOT NULL
  AND length(trim(p.designation)) >= 2
ON CONFLICT (name) DO NOTHING;

-- Ensure departments also includes any distinct department already used on profiles
INSERT INTO public.departments (name, code, description)
SELECT DISTINCT
  trim(p.department) AS name,
  upper(regexp_replace(left(trim(p.department), 12), '[^A-Za-z0-9]+', '', 'g')) || '-' || substr(md5(lower(trim(p.department))), 1, 4) AS code,
  'Synced from existing employee profile'
FROM public.profiles p
WHERE p.department IS NOT NULL
  AND length(trim(p.department)) >= 2
  AND NOT EXISTS (
    SELECT 1 FROM public.departments d WHERE lower(d.name) = lower(trim(p.department))
  )
ON CONFLICT (code) DO NOTHING;
