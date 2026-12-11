-- 0035 — Admin Feature Control (2026-12-11)
--
-- One table of feature availability settings plus an immutable change history.
-- Availability is a second gate in the existing permission resolver
-- (PermissionService.resolveActorAccess): a disabled feature forces its
-- permission actions to "none" and refuses its pages. An "enabled" row never
-- grants anything; role permissions, custom roles and employee overrides
-- (role_permissions / employee_permission_overrides / rbac_custom_roles) stay
-- the only source of authorization.
--
-- Writes go only through rpc_set_feature_configuration (active Admin, reason
-- required), which records every change in feature_configuration_history in
-- the same transaction. Nothing deletes or edits history.

-- 1. Settings ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.feature_configurations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  feature_key TEXT NOT NULL CHECK (feature_key ~ '^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$' AND length(feature_key) <= 120),
  scope_type TEXT NOT NULL CHECK (scope_type IN ('org', 'role', 'custom_role', 'department', 'team', 'employee')),
  scope_ref TEXT NOT NULL DEFAULT '' CHECK (length(scope_ref) <= 120),
  mode TEXT NOT NULL CHECK (mode IN ('enabled', 'disabled')),
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT feature_configurations_scope_ref_ck CHECK ((scope_type = 'org') = (scope_ref = '')),
  CONSTRAINT feature_configurations_window_ck CHECK (expires_at IS NULL OR expires_at > effective_from),
  CONSTRAINT feature_configurations_unique UNIQUE (feature_key, scope_type, scope_ref)
);

CREATE INDEX IF NOT EXISTS idx_feature_configurations_scope
  ON public.feature_configurations (scope_type, scope_ref);

ALTER TABLE public.feature_configurations ENABLE ROW LEVEL SECURITY;

-- Every active employee resolves their own availability on each request, so
-- shared scopes are readable; employee-specific rows only by that employee and Admin.
DROP POLICY IF EXISTS feature_configurations_select ON public.feature_configurations;
CREATE POLICY feature_configurations_select ON public.feature_configurations FOR SELECT
  TO authenticated
  USING (
    (SELECT public.app_is_active())
    AND (
      scope_type <> 'employee'
      OR scope_ref = (SELECT auth.uid())::text
      OR (SELECT public.app_role()) = 'admin'
    )
  );
-- No INSERT / UPDATE / DELETE policies: writes only through the RPC below.
REVOKE INSERT, UPDATE, DELETE ON public.feature_configurations FROM anon, authenticated;
REVOKE ALL ON public.feature_configurations FROM anon;

-- 2. Immutable history -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.feature_configuration_history (
  id BIGSERIAL PRIMARY KEY,
  feature_key TEXT NOT NULL,
  scope_type TEXT NOT NULL,
  scope_ref TEXT NOT NULL,
  previous_mode TEXT NULL,
  new_mode TEXT NULL,
  previous_window JSONB NULL,
  new_window JSONB NULL,
  reason TEXT NOT NULL,
  restored_from BIGINT NULL REFERENCES public.feature_configuration_history(id),
  -- No FK: history is append-only and must survive employee deletion (0030).
  changed_by UUID NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_feature_configuration_history_key
  ON public.feature_configuration_history (feature_key, changed_at DESC);

ALTER TABLE public.feature_configuration_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS feature_configuration_history_select ON public.feature_configuration_history;
CREATE POLICY feature_configuration_history_select ON public.feature_configuration_history FOR SELECT
  TO authenticated
  USING ((SELECT public.app_is_active()) AND (SELECT public.app_role()) = 'admin');
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.feature_configuration_history FROM anon, authenticated;
REVOKE ALL ON public.feature_configuration_history FROM anon;

CREATE OR REPLACE FUNCTION public.tg_feature_history_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'Feature configuration history is append-only.' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_feature_history_immutable ON public.feature_configuration_history;
CREATE TRIGGER trg_feature_history_immutable
  BEFORE UPDATE OR DELETE ON public.feature_configuration_history
  FOR EACH ROW EXECUTE FUNCTION public.tg_feature_history_immutable();

-- 3. Single write path -----------------------------------------------------------
-- p_mode: 'enabled' | 'disabled' | 'inherit' (inherit removes the row).
-- The application validates the key against its feature registry, refuses
-- protected features and checks scope references; this function re-checks the
-- caller, the shape and the reason, and writes history atomically.
CREATE OR REPLACE FUNCTION public.rpc_set_feature_configuration(
  p_feature_key TEXT,
  p_scope_type TEXT,
  p_scope_ref TEXT,
  p_mode TEXT,
  p_reason TEXT,
  p_effective_from TIMESTAMPTZ DEFAULT NULL,
  p_expires_at TIMESTAMPTZ DEFAULT NULL,
  p_restored_from BIGINT DEFAULT NULL
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_ref TEXT := COALESCE(p_scope_ref, '');
  v_prev public.feature_configurations%ROWTYPE;
  v_hist BIGINT;
BEGIN
  IF v_uid IS NULL OR NOT public.app_is_active() OR public.app_role() <> 'admin' THEN
    RAISE EXCEPTION 'Only an active Admin may change feature configuration.' USING ERRCODE = '42501';
  END IF;
  IF p_mode NOT IN ('enabled', 'disabled', 'inherit') THEN
    RAISE EXCEPTION 'Invalid mode.' USING ERRCODE = '22023';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'A reason of at least 3 characters is required.' USING ERRCODE = '22023';
  END IF;
  IF p_feature_key LIKE 'administration%' OR p_feature_key LIKE 'core%' THEN
    RAISE EXCEPTION 'Protected features cannot be changed.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_prev FROM public.feature_configurations
   WHERE feature_key = p_feature_key AND scope_type = p_scope_type AND scope_ref = v_ref
   FOR UPDATE;

  IF p_mode = 'inherit' THEN
    DELETE FROM public.feature_configurations
     WHERE feature_key = p_feature_key AND scope_type = p_scope_type AND scope_ref = v_ref;
  ELSE
    INSERT INTO public.feature_configurations AS fc
      (feature_key, scope_type, scope_ref, mode, reason, effective_from, expires_at, created_by, updated_by)
    VALUES
      (p_feature_key, p_scope_type, v_ref, p_mode, btrim(p_reason), COALESCE(p_effective_from, now()), p_expires_at, v_uid, v_uid)
    ON CONFLICT (feature_key, scope_type, scope_ref) DO UPDATE
      SET mode = EXCLUDED.mode,
          reason = EXCLUDED.reason,
          effective_from = EXCLUDED.effective_from,
          expires_at = EXCLUDED.expires_at,
          version = fc.version + 1,
          updated_by = v_uid,
          updated_at = now();
  END IF;

  INSERT INTO public.feature_configuration_history
    (feature_key, scope_type, scope_ref, previous_mode, new_mode, previous_window, new_window, reason, restored_from, changed_by)
  VALUES (
    p_feature_key, p_scope_type, v_ref,
    v_prev.mode,
    CASE WHEN p_mode = 'inherit' THEN NULL ELSE p_mode END,
    CASE WHEN v_prev.id IS NULL THEN NULL
         ELSE jsonb_build_object('effective_from', v_prev.effective_from, 'expires_at', v_prev.expires_at) END,
    CASE WHEN p_mode = 'inherit' THEN NULL
         ELSE jsonb_build_object('effective_from', COALESCE(p_effective_from, now()), 'expires_at', p_expires_at) END,
    btrim(p_reason), p_restored_from, v_uid
  )
  RETURNING id INTO v_hist;

  RETURN v_hist;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_set_feature_configuration(TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_set_feature_configuration(TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, BIGINT) TO authenticated;
REVOKE ALL ON FUNCTION public.tg_feature_history_immutable() FROM PUBLIC, anon, authenticated;
