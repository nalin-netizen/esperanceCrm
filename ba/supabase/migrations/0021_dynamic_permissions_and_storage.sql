-- ============================================================================
-- Esperance Operating System (EOS V1.1)
-- Migration 0021: Dynamic Role Permissions, Employee Overrides & Private Storage
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Enums
-- ----------------------------------------------------------------------------

DO $$ BEGIN
  CREATE TYPE public.access_scope AS ENUM (
    'all',
    'team',
    'own',
    'limited',
    'none'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.permission_override_mode AS ENUM (
    'inherit',
    'allow',
    'deny'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ----------------------------------------------------------------------------
-- Permission Revision Tracking on Profiles
-- ----------------------------------------------------------------------------

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS permission_revision INTEGER NOT NULL DEFAULT 1;

-- ----------------------------------------------------------------------------
-- Dynamic Role Permissions Table
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.role_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role public.app_role NOT NULL,
  action TEXT NOT NULL,
  scope public.access_scope NOT NULL,
  reason TEXT,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_role_permissions_role_action UNIQUE (role, action)
);

CREATE INDEX IF NOT EXISTS idx_role_permissions_role ON public.role_permissions(role);
CREATE INDEX IF NOT EXISTS idx_role_permissions_action ON public.role_permissions(action);

-- ----------------------------------------------------------------------------
-- Individual Employee Permission Overrides Table
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.employee_permission_overrides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  mode public.permission_override_mode NOT NULL DEFAULT 'inherit',
  scope public.access_scope,
  is_temporary BOOLEAN NOT NULL DEFAULT false,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ,
  reason TEXT NOT NULL,
  granted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_emp_perm_overrides_user_action UNIQUE (user_id, action),
  CONSTRAINT chk_emp_perm_override_dates CHECK (expires_at IS NULL OR expires_at > effective_from),
  CONSTRAINT chk_emp_perm_override_allow_scope CHECK (mode <> 'allow' OR scope IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_emp_perm_overrides_user ON public.employee_permission_overrides(user_id);
CREATE INDEX IF NOT EXISTS idx_emp_perm_overrides_expiry ON public.employee_permission_overrides(expires_at) WHERE expires_at IS NOT NULL;

-- ----------------------------------------------------------------------------
-- Updated-At & Admin Security Invariant Triggers
-- ----------------------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_role_permissions_updated_at ON public.role_permissions;
CREATE TRIGGER trg_role_permissions_updated_at
  BEFORE UPDATE ON public.role_permissions
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

DROP TRIGGER IF EXISTS trg_emp_perm_overrides_updated_at ON public.employee_permission_overrides;
CREATE TRIGGER trg_emp_perm_overrides_updated_at
  BEFORE UPDATE ON public.employee_permission_overrides
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

CREATE OR REPLACE FUNCTION public.tg_protect_admin_core_permissions()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.role = 'admin' AND NEW.action IN ('settings:manage', 'user:manage_roles', 'user:create', 'audit:read') AND NEW.scope <> 'all' THEN
    RAISE EXCEPTION 'Protected Admin security permissions (%) cannot be downgraded below all.', NEW.action;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_admin_core_permissions ON public.role_permissions;
CREATE TRIGGER trg_protect_admin_core_permissions
  BEFORE INSERT OR UPDATE ON public.role_permissions
  FOR EACH ROW EXECUTE FUNCTION public.tg_protect_admin_core_permissions();

CREATE OR REPLACE FUNCTION public.tg_bump_role_permission_revision()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target_role public.app_role;
BEGIN
  target_role := COALESCE(NEW.role, OLD.role);
  UPDATE public.profiles
    SET permission_revision = permission_revision + 1
    WHERE role = target_role;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_bump_role_permission_revision ON public.role_permissions;
CREATE TRIGGER trg_bump_role_permission_revision
  AFTER INSERT OR UPDATE OR DELETE ON public.role_permissions
  FOR EACH ROW EXECUTE FUNCTION public.tg_bump_role_permission_revision();

CREATE OR REPLACE FUNCTION public.tg_bump_emp_permission_revision()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target_user UUID;
BEGIN
  target_user := COALESCE(NEW.user_id, OLD.user_id);
  UPDATE public.profiles
    SET permission_revision = permission_revision + 1
    WHERE id = target_user;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_bump_emp_permission_revision ON public.employee_permission_overrides;
CREATE TRIGGER trg_bump_emp_permission_revision
  AFTER INSERT OR UPDATE OR DELETE ON public.employee_permission_overrides
  FOR EACH ROW EXECUTE FUNCTION public.tg_bump_emp_permission_revision();

-- ----------------------------------------------------------------------------
-- Database Effective Permission Resolver Helper
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.app_effective_scope(p_action TEXT)
RETURNS public.access_scope
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role public.app_role;
  v_ovr RECORD;
  v_role_scope public.access_scope;
BEGIN
  IF NOT public.app_is_active() THEN
    RETURN 'none'::public.access_scope;
  END IF;

  SELECT role INTO v_role FROM public.profiles WHERE id = auth.uid();
  IF v_role IS NULL THEN
    RETURN 'none'::public.access_scope;
  END IF;

  SELECT mode, scope
    INTO v_ovr
    FROM public.employee_permission_overrides
    WHERE user_id = auth.uid()
      AND action = p_action
      AND effective_from <= now()
      AND (expires_at IS NULL OR expires_at > now())
    LIMIT 1;

  IF FOUND THEN
    IF v_ovr.mode = 'deny' THEN
      RETURN 'none'::public.access_scope;
    ELSIF v_ovr.mode = 'allow' AND v_ovr.scope IS NOT NULL THEN
      RETURN v_ovr.scope;
    END IF;
  END IF;

  SELECT scope INTO v_role_scope
    FROM public.role_permissions
    WHERE role = v_role AND action = p_action
    LIMIT 1;

  RETURN COALESCE(v_role_scope, 'none'::public.access_scope);
END;
$$;

-- ----------------------------------------------------------------------------
-- RLS Policies for Permission Tables
-- ----------------------------------------------------------------------------

ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_permission_overrides ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS role_permissions_select ON public.role_permissions;
CREATE POLICY role_permissions_select ON public.role_permissions FOR SELECT
  USING (public.app_is_active());

DROP POLICY IF EXISTS role_permissions_admin_write ON public.role_permissions;
CREATE POLICY role_permissions_admin_write ON public.role_permissions FOR ALL
  USING (public.app_is_active() AND public.app_role() = 'admin')
  WITH CHECK (public.app_is_active() AND public.app_role() = 'admin');

DROP POLICY IF EXISTS emp_perm_overrides_select ON public.employee_permission_overrides;
CREATE POLICY emp_perm_overrides_select ON public.employee_permission_overrides FOR SELECT
  USING (
    public.app_is_active()
    AND (public.app_role() = 'admin' OR user_id = auth.uid())
  );

DROP POLICY IF EXISTS emp_perm_overrides_admin_write ON public.employee_permission_overrides;
CREATE POLICY emp_perm_overrides_admin_write ON public.employee_permission_overrides FOR ALL
  USING (public.app_is_active() AND public.app_role() = 'admin')
  WITH CHECK (public.app_is_active() AND public.app_role() = 'admin');

-- ----------------------------------------------------------------------------
-- Seed Default Role Permissions Matching PERMISSION_MATRIX (Idempotent)
-- ----------------------------------------------------------------------------

INSERT INTO public.role_permissions (role, action, scope, reason)
SELECT v.role::public.app_role, v.action, v.scope::public.access_scope, 'Initial EOS baseline policy'
FROM (VALUES
  ('admin', 'lead:read', 'all'), ('ops_manager', 'lead:read', 'all'), ('manager', 'lead:read', 'team'), ('hr', 'lead:read', 'none'), ('sdr', 'lead:read', 'own'), ('bdm', 'lead:read', 'own'), ('sales', 'lead:read', 'own'),
  ('admin', 'lead:create', 'all'), ('ops_manager', 'lead:create', 'all'), ('manager', 'lead:create', 'team'), ('hr', 'lead:create', 'none'), ('sdr', 'lead:create', 'own'), ('bdm', 'lead:create', 'none'), ('sales', 'lead:create', 'own'),
  ('admin', 'lead:update', 'all'), ('ops_manager', 'lead:update', 'all'), ('manager', 'lead:update', 'team'), ('hr', 'lead:update', 'none'), ('sdr', 'lead:update', 'own'), ('bdm', 'lead:update', 'own'), ('sales', 'lead:update', 'own'),
  ('admin', 'lead:import', 'all'), ('ops_manager', 'lead:import', 'all'), ('manager', 'lead:import', 'team'), ('hr', 'lead:import', 'none'), ('sdr', 'lead:import', 'own'), ('bdm', 'lead:import', 'none'), ('sales', 'lead:import', 'own'),
  ('admin', 'work:import', 'all'), ('ops_manager', 'work:import', 'all'), ('manager', 'work:import', 'team'), ('hr', 'work:import', 'none'), ('sdr', 'work:import', 'own'), ('bdm', 'work:import', 'none'), ('sales', 'work:import', 'own'),
  ('admin', 'client:register_prospect', 'all'), ('ops_manager', 'client:register_prospect', 'all'), ('manager', 'client:register_prospect', 'team'), ('hr', 'client:register_prospect', 'none'), ('sdr', 'client:register_prospect', 'own'), ('bdm', 'client:register_prospect', 'own'), ('sales', 'client:register_prospect', 'own'),
  ('admin', 'client:read', 'all'), ('ops_manager', 'client:read', 'all'), ('manager', 'client:read', 'team'), ('hr', 'client:read', 'none'), ('sdr', 'client:read', 'limited'), ('bdm', 'client:read', 'own'), ('sales', 'client:read', 'own'),
  ('admin', 'client:read_commercial', 'all'), ('ops_manager', 'client:read_commercial', 'all'), ('manager', 'client:read_commercial', 'team'), ('hr', 'client:read_commercial', 'none'), ('sdr', 'client:read_commercial', 'none'), ('bdm', 'client:read_commercial', 'own'), ('sales', 'client:read_commercial', 'own'),
  ('admin', 'transfer:initiate', 'all'), ('ops_manager', 'transfer:initiate', 'all'), ('manager', 'transfer:initiate', 'team'), ('hr', 'transfer:initiate', 'none'), ('sdr', 'transfer:initiate', 'own'), ('bdm', 'transfer:initiate', 'own'), ('sales', 'transfer:initiate', 'own'),
  ('admin', 'transfer:approve', 'all'), ('ops_manager', 'transfer:approve', 'all'), ('manager', 'transfer:approve', 'team'), ('hr', 'transfer:approve', 'none'), ('sdr', 'transfer:approve', 'none'), ('bdm', 'transfer:approve', 'none'), ('sales', 'transfer:approve', 'none'),
  ('admin', 'transfer:accept', 'all'), ('ops_manager', 'transfer:accept', 'all'), ('manager', 'transfer:accept', 'team'), ('hr', 'transfer:accept', 'none'), ('sdr', 'transfer:accept', 'none'), ('bdm', 'transfer:accept', 'own'), ('sales', 'transfer:accept', 'own'),
  ('admin', 'transfer:override', 'all'), ('ops_manager', 'transfer:override', 'all'), ('manager', 'transfer:override', 'none'), ('hr', 'transfer:override', 'none'), ('sdr', 'transfer:override', 'none'), ('bdm', 'transfer:override', 'none'), ('sales', 'transfer:override', 'none'),
  ('admin', 'activity:create', 'all'), ('ops_manager', 'activity:create', 'all'), ('manager', 'activity:create', 'team'), ('hr', 'activity:create', 'none'), ('sdr', 'activity:create', 'own'), ('bdm', 'activity:create', 'own'), ('sales', 'activity:create', 'own'),
  ('admin', 'activity:read', 'all'), ('ops_manager', 'activity:read', 'all'), ('manager', 'activity:read', 'team'), ('hr', 'activity:read', 'none'), ('sdr', 'activity:read', 'own'), ('bdm', 'activity:read', 'own'), ('sales', 'activity:read', 'own'),
  ('admin', 'activity:correct', 'all'), ('ops_manager', 'activity:correct', 'all'), ('manager', 'activity:correct', 'team'), ('hr', 'activity:correct', 'none'), ('sdr', 'activity:correct', 'none'), ('bdm', 'activity:correct', 'none'), ('sales', 'activity:correct', 'none'),
  ('admin', 'meeting:manage', 'all'), ('ops_manager', 'meeting:manage', 'all'), ('manager', 'meeting:manage', 'team'), ('hr', 'meeting:manage', 'none'), ('sdr', 'meeting:manage', 'own'), ('bdm', 'meeting:manage', 'own'), ('sales', 'meeting:manage', 'own'),
  ('admin', 'deal:read', 'all'), ('ops_manager', 'deal:read', 'all'), ('manager', 'deal:read', 'team'), ('hr', 'deal:read', 'none'), ('sdr', 'deal:read', 'limited'), ('bdm', 'deal:read', 'own'), ('sales', 'deal:read', 'own'),
  ('admin', 'deal:write', 'all'), ('ops_manager', 'deal:write', 'all'), ('manager', 'deal:write', 'team'), ('hr', 'deal:write', 'none'), ('sdr', 'deal:write', 'none'), ('bdm', 'deal:write', 'own'), ('sales', 'deal:write', 'own'),
  ('admin', 'proposal:manage', 'all'), ('ops_manager', 'proposal:manage', 'all'), ('manager', 'proposal:manage', 'team'), ('hr', 'proposal:manage', 'none'), ('sdr', 'proposal:manage', 'none'), ('bdm', 'proposal:manage', 'own'), ('sales', 'proposal:manage', 'own'),
  ('admin', 'onboarding:finalize', 'all'), ('ops_manager', 'onboarding:finalize', 'all'), ('manager', 'onboarding:finalize', 'team'), ('hr', 'onboarding:finalize', 'none'), ('sdr', 'onboarding:finalize', 'none'), ('bdm', 'onboarding:finalize', 'own'), ('sales', 'onboarding:finalize', 'own'),
  ('admin', 'onboarding:handover_ack', 'all'), ('ops_manager', 'onboarding:handover_ack', 'all'), ('manager', 'onboarding:handover_ack', 'none'), ('hr', 'onboarding:handover_ack', 'none'), ('sdr', 'onboarding:handover_ack', 'none'), ('bdm', 'onboarding:handover_ack', 'none'), ('sales', 'onboarding:handover_ack', 'none'),
  ('admin', 'daily_update:submit', 'own'), ('ops_manager', 'daily_update:submit', 'own'), ('manager', 'daily_update:submit', 'own'), ('hr', 'daily_update:submit', 'own'), ('sdr', 'daily_update:submit', 'own'), ('bdm', 'daily_update:submit', 'own'), ('sales', 'daily_update:submit', 'own'),
  ('admin', 'daily_update:review', 'all'), ('ops_manager', 'daily_update:review', 'all'), ('manager', 'daily_update:review', 'team'), ('hr', 'daily_update:review', 'all'), ('sdr', 'daily_update:review', 'none'), ('bdm', 'daily_update:review', 'none'), ('sales', 'daily_update:review', 'none'),
  ('admin', 'kpi:read', 'all'), ('ops_manager', 'kpi:read', 'all'), ('manager', 'kpi:read', 'team'), ('hr', 'kpi:read', 'all'), ('sdr', 'kpi:read', 'own'), ('bdm', 'kpi:read', 'own'), ('sales', 'kpi:read', 'own'),
  ('admin', 'kpi:configure', 'all'), ('ops_manager', 'kpi:configure', 'none'), ('manager', 'kpi:configure', 'none'), ('hr', 'kpi:configure', 'none'), ('sdr', 'kpi:configure', 'none'), ('bdm', 'kpi:configure', 'none'), ('sales', 'kpi:configure', 'none'),
  ('admin', 'performance:coach', 'all'), ('ops_manager', 'performance:coach', 'all'), ('manager', 'performance:coach', 'team'), ('hr', 'performance:coach', 'none'), ('sdr', 'performance:coach', 'none'), ('bdm', 'performance:coach', 'none'), ('sales', 'performance:coach', 'none'),
  ('admin', 'performance:target_manage', 'all'), ('ops_manager', 'performance:target_manage', 'none'), ('manager', 'performance:target_manage', 'team'), ('hr', 'performance:target_manage', 'none'), ('sdr', 'performance:target_manage', 'none'), ('bdm', 'performance:target_manage', 'none'), ('sales', 'performance:target_manage', 'none'),
  ('admin', 'employee:read_directory', 'all'), ('ops_manager', 'employee:read_directory', 'limited'), ('manager', 'employee:read_directory', 'team'), ('hr', 'employee:read_directory', 'all'), ('sdr', 'employee:read_directory', 'own'), ('bdm', 'employee:read_directory', 'own'), ('sales', 'employee:read_directory', 'own'),
  ('admin', 'employee:read_private', 'all'), ('ops_manager', 'employee:read_private', 'none'), ('manager', 'employee:read_private', 'none'), ('hr', 'employee:read_private', 'all'), ('sdr', 'employee:read_private', 'none'), ('bdm', 'employee:read_private', 'none'), ('sales', 'employee:read_private', 'none'),
  ('admin', 'employee:manage_hr', 'all'), ('ops_manager', 'employee:manage_hr', 'none'), ('manager', 'employee:manage_hr', 'none'), ('hr', 'employee:manage_hr', 'all'), ('sdr', 'employee:manage_hr', 'none'), ('bdm', 'employee:manage_hr', 'none'), ('sales', 'employee:manage_hr', 'none'),
  ('admin', 'hr_document:read', 'all'), ('ops_manager', 'hr_document:read', 'none'), ('manager', 'hr_document:read', 'none'), ('hr', 'hr_document:read', 'all'), ('sdr', 'hr_document:read', 'own'), ('bdm', 'hr_document:read', 'own'), ('sales', 'hr_document:read', 'own'),
  ('admin', 'hr_document:manage', 'all'), ('ops_manager', 'hr_document:manage', 'none'), ('manager', 'hr_document:manage', 'none'), ('hr', 'hr_document:manage', 'all'), ('sdr', 'hr_document:manage', 'own'), ('bdm', 'hr_document:manage', 'own'), ('sales', 'hr_document:manage', 'own'),
  ('admin', 'hiring:read', 'all'), ('ops_manager', 'hiring:read', 'all'), ('manager', 'hiring:read', 'team'), ('hr', 'hiring:read', 'all'), ('sdr', 'hiring:read', 'none'), ('bdm', 'hiring:read', 'none'), ('sales', 'hiring:read', 'none'),
  ('admin', 'hiring:manage', 'all'), ('ops_manager', 'hiring:manage', 'none'), ('manager', 'hiring:manage', 'none'), ('hr', 'hiring:manage', 'all'), ('sdr', 'hiring:manage', 'none'), ('bdm', 'hiring:manage', 'none'), ('sales', 'hiring:manage', 'none'),
  ('admin', 'user:create', 'all'), ('ops_manager', 'user:create', 'none'), ('manager', 'user:create', 'none'), ('hr', 'user:create', 'none'), ('sdr', 'user:create', 'none'), ('bdm', 'user:create', 'none'), ('sales', 'user:create', 'none'),
  ('admin', 'user:manage_roles', 'all'), ('ops_manager', 'user:manage_roles', 'none'), ('manager', 'user:manage_roles', 'none'), ('hr', 'user:manage_roles', 'none'), ('sdr', 'user:manage_roles', 'none'), ('bdm', 'user:manage_roles', 'none'), ('sales', 'user:manage_roles', 'none'),
  ('admin', 'user:reset_password', 'all'), ('ops_manager', 'user:reset_password', 'none'), ('manager', 'user:reset_password', 'none'), ('hr', 'user:reset_password', 'none'), ('sdr', 'user:reset_password', 'none'), ('bdm', 'user:reset_password', 'none'), ('sales', 'user:reset_password', 'none'),
  ('admin', 'team:manage', 'all'), ('ops_manager', 'team:manage', 'none'), ('manager', 'team:manage', 'none'), ('hr', 'team:manage', 'none'), ('sdr', 'team:manage', 'none'), ('bdm', 'team:manage', 'none'), ('sales', 'team:manage', 'none'),
  ('admin', 'settings:manage', 'all'), ('ops_manager', 'settings:manage', 'none'), ('manager', 'settings:manage', 'none'), ('hr', 'settings:manage', 'none'), ('sdr', 'settings:manage', 'none'), ('bdm', 'settings:manage', 'none'), ('sales', 'settings:manage', 'none'),
  ('admin', 'audit:read', 'all'), ('ops_manager', 'audit:read', 'limited'), ('manager', 'audit:read', 'none'), ('hr', 'audit:read', 'limited'), ('sdr', 'audit:read', 'none'), ('bdm', 'audit:read', 'none'), ('sales', 'audit:read', 'none'),
  ('admin', 'report:export', 'all'), ('ops_manager', 'report:export', 'all'), ('manager', 'report:export', 'team'), ('hr', 'report:export', 'limited'), ('sdr', 'report:export', 'own'), ('bdm', 'report:export', 'own'), ('sales', 'report:export', 'own'),
  ('admin', 'attendance:self', 'own'), ('ops_manager', 'attendance:self', 'own'), ('manager', 'attendance:self', 'own'), ('hr', 'attendance:self', 'own'), ('sdr', 'attendance:self', 'own'), ('bdm', 'attendance:self', 'own'), ('sales', 'attendance:self', 'own'),
  ('admin', 'attendance:read_team', 'all'), ('ops_manager', 'attendance:read_team', 'all'), ('manager', 'attendance:read_team', 'team'), ('hr', 'attendance:read_team', 'all'), ('sdr', 'attendance:read_team', 'none'), ('bdm', 'attendance:read_team', 'none'), ('sales', 'attendance:read_team', 'none'),
  ('admin', 'attendance:manage', 'all'), ('ops_manager', 'attendance:manage', 'none'), ('manager', 'attendance:manage', 'none'), ('hr', 'attendance:manage', 'all'), ('sdr', 'attendance:manage', 'none'), ('bdm', 'attendance:manage', 'none'), ('sales', 'attendance:manage', 'none'),
  ('admin', 'attendance:approve_requests', 'all'), ('ops_manager', 'attendance:approve_requests', 'all'), ('manager', 'attendance:approve_requests', 'team'), ('hr', 'attendance:approve_requests', 'all'), ('sdr', 'attendance:approve_requests', 'none'), ('bdm', 'attendance:approve_requests', 'none'), ('sales', 'attendance:approve_requests', 'none'),
  ('admin', 'availability:read', 'all'), ('ops_manager', 'availability:read', 'all'), ('manager', 'availability:read', 'team'), ('hr', 'availability:read', 'all'), ('sdr', 'availability:read', 'team'), ('bdm', 'availability:read', 'team'), ('sales', 'availability:read', 'team'),
  ('admin', 'schedule:manage', 'all'), ('ops_manager', 'schedule:manage', 'none'), ('manager', 'schedule:manage', 'none'), ('hr', 'schedule:manage', 'all'), ('sdr', 'schedule:manage', 'none'), ('bdm', 'schedule:manage', 'none'), ('sales', 'schedule:manage', 'none')
) AS v(role, action, scope)
ON CONFLICT (role, action) DO NOTHING;

-- ----------------------------------------------------------------------------
-- Private Supabase Storage Buckets & Object RLS Policies (Part 18)
-- ----------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'private',
    'private',
    false,
    15728640,
    ARRAY[
      'application/pdf',
      'text/csv',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'image/png',
      'image/jpeg'
    ]
  ),
  (
    'hr_confidential',
    'hr_confidential',
    false,
    15728640,
    ARRAY[
      'application/pdf',
      'text/csv',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'image/png',
      'image/jpeg'
    ]
  )
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS eos_storage_private_select ON storage.objects;
CREATE POLICY eos_storage_private_select ON storage.objects FOR SELECT
  USING (
    public.app_is_active()
    AND (
      (
        bucket_id = 'private'
        AND (
          public.app_role() IN ('admin', 'ops_manager')
          OR (storage.foldername(name))[4] = auth.uid()::text
        )
      )
      OR (
        bucket_id = 'hr_confidential'
        AND (
          public.app_role() IN ('admin', 'hr')
          OR (storage.foldername(name))[4] = auth.uid()::text
        )
      )
    )
  );

DROP POLICY IF EXISTS eos_storage_private_insert ON storage.objects;
CREATE POLICY eos_storage_private_insert ON storage.objects FOR INSERT
  WITH CHECK (
    public.app_is_active()
    AND bucket_id IN ('private', 'hr_confidential')
    AND (storage.foldername(name))[4] = auth.uid()::text
  );

DROP POLICY IF EXISTS eos_storage_private_delete ON storage.objects;
CREATE POLICY eos_storage_private_delete ON storage.objects FOR DELETE
  USING (
    public.app_is_active()
    AND bucket_id IN ('private', 'hr_confidential')
    AND public.app_role() = 'admin'
  );
