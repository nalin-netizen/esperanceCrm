-- ============================================================================
-- PROPOSED, NOT APPLIED. Do not copy into migrations/ until reviewed and run
-- against a staging project first. Written 2026-12-10 without database access.
--
-- Moves custom roles from application_settings['rbac_custom_roles'] (the
-- interim store used by CustomRoleService) into tables, and makes RLS honour
-- them so a custom role narrows DATABASE access, not only application access.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.custom_roles (
  id UUID PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  template_role public.app_role NOT NULL CHECK (template_role <> 'admin'),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  revision INTEGER NOT NULL DEFAULT 1,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.custom_role_permissions (
  role_id UUID NOT NULL REFERENCES public.custom_roles(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action NOT IN ('settings:manage', 'user:manage_roles', 'user:create', 'audit:read')),
  record_scope TEXT NOT NULL CHECK (record_scope IN ('own','assigned','direct_reports','team','department','selected','org')),
  enforced_scope public.access_scope NOT NULL,
  PRIMARY KEY (role_id, action)
);

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS custom_role_id UUID REFERENCES public.custom_roles(id) ON DELETE RESTRICT;

-- Admin profiles never hold a custom role.
CREATE OR REPLACE FUNCTION public.tg_profiles_custom_role_guard()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.custom_role_id IS NOT NULL AND NEW.role = 'admin' THEN
    RAISE EXCEPTION 'Admin profiles cannot hold a custom role.';
  END IF;
  IF NEW.custom_role_id IS DISTINCT FROM OLD.custom_role_id THEN
    NEW.permission_revision := COALESCE(OLD.permission_revision, 1) + 1;
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_profiles_custom_role_guard ON public.profiles;
CREATE TRIGGER trg_profiles_custom_role_guard BEFORE UPDATE OF custom_role_id, role ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_profiles_custom_role_guard();

ALTER TABLE public.custom_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.custom_role_permissions ENABLE ROW LEVEL SECURITY;
CREATE POLICY custom_roles_admin ON public.custom_roles FOR ALL
  USING (public.app_is_active() AND public.app_role() = 'admin')
  WITH CHECK (public.app_is_active() AND public.app_role() = 'admin');
CREATE POLICY custom_role_permissions_admin ON public.custom_role_permissions FOR ALL
  USING (public.app_is_active() AND public.app_role() = 'admin')
  WITH CHECK (public.app_is_active() AND public.app_role() = 'admin');

-- app_effective_scope: same precedence as ba/src/authorization/resolver.ts.
CREATE OR REPLACE FUNCTION public.app_effective_scope(p_action TEXT)
RETURNS public.access_scope LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_role public.app_role;
  v_custom UUID;
  v_custom_status TEXT;
  v_ovr RECORD;
  v_scope public.access_scope;
BEGIN
  IF NOT public.app_is_active() THEN RETURN 'none'; END IF;
  SELECT p.role, p.custom_role_id INTO v_role, v_custom FROM public.profiles p WHERE p.id = auth.uid();
  IF v_role IS NULL THEN RETURN 'none'; END IF;
  IF v_role = 'admin' AND p_action IN ('settings:manage','user:manage_roles','user:create','audit:read') THEN RETURN 'all'; END IF;

  SELECT mode, scope INTO v_ovr FROM public.employee_permission_overrides
   WHERE user_id = auth.uid() AND action = p_action AND effective_from <= now()
     AND (expires_at IS NULL OR expires_at > now()) LIMIT 1;
  IF FOUND THEN
    IF v_ovr.mode = 'deny' THEN RETURN 'none'; END IF;
    IF v_ovr.mode = 'allow' AND v_ovr.scope IS NOT NULL THEN
      IF v_role <> 'admin' AND p_action IN ('settings:manage','user:manage_roles','user:create','audit:read') THEN RETURN 'none'; END IF;
      RETURN v_ovr.scope;
    END IF;
  END IF;

  IF v_custom IS NOT NULL AND v_role <> 'admin' THEN
    SELECT status INTO v_custom_status FROM public.custom_roles WHERE id = v_custom;
    IF v_custom_status IS DISTINCT FROM 'active' THEN RETURN 'none'; END IF;
    SELECT enforced_scope INTO v_scope FROM public.custom_role_permissions WHERE role_id = v_custom AND action = p_action;
    RETURN COALESCE(v_scope, 'none');
  END IF;

  SELECT scope INTO v_scope FROM public.role_permissions WHERE role = v_role AND action = p_action LIMIT 1;
  RETURN COALESCE(v_scope, 'none');
END; $$;

-- Follow-up (separate migration): rewrite table policies that test
-- app_role() IN (...) to test app_effective_scope('<action>') instead, table by
-- table, with the live-role regression run after each batch.
