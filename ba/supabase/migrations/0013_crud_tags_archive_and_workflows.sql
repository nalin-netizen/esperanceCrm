-- =============================================================================
-- EOS Migration 0013: Global Tags, Soft-Archive Lifecycle, Priorities & CRUD
-- =============================================================================

-- 1. Soft-archive & priority columns on core tables
ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS alternate_phone TEXT,
  ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS archived_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS notes TEXT,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS archived_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS archived_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.proposals
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS archived_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.candidates
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS archived_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.employee_documents
  ADD COLUMN IF NOT EXISTS verified_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS archived_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.interviews
  ADD COLUMN IF NOT EXISTS feedback_notes TEXT,
  ADD COLUMN IF NOT EXISTS rating INTEGER CHECK (rating IS NULL OR (rating >= 1 AND rating <= 5));

-- Partial indexes for active (non-archived) queries
CREATE INDEX IF NOT EXISTS idx_leads_active_created ON public.leads(created_at DESC) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_leads_priority_active ON public.leads(priority, created_at DESC) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_clients_active_created ON public.clients(created_at DESC) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_deals_active_stage ON public.deals(stage, updated_at DESC) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_proposals_active_deal ON public.proposals(deal_id, version DESC) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_candidates_active_stage ON public.candidates(stage, updated_at DESC) WHERE archived_at IS NULL;

-- 2. Global Tagging System (Leads & Clients)
CREATE TABLE IF NOT EXISTS public.tags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL DEFAULT 'green',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.lead_tags (
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  tag_id UUID NOT NULL REFERENCES public.tags(id) ON DELETE CASCADE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (lead_id, tag_id)
);

CREATE INDEX IF NOT EXISTS idx_lead_tags_tag ON public.lead_tags(tag_id);

CREATE TABLE IF NOT EXISTS public.client_tags (
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  tag_id UUID NOT NULL REFERENCES public.tags(id) ON DELETE CASCADE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, tag_id)
);

CREATE INDEX IF NOT EXISTS idx_client_tags_tag ON public.client_tags(tag_id);

-- 3. Multi-contact persons per Client
CREATE TABLE IF NOT EXISTS public.client_contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  designation TEXT,
  email TEXT,
  phone TEXT,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_client_contacts_client ON public.client_contacts(client_id);

-- 4. RLS Policies for Tags & Client Contacts
ALTER TABLE public.tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_contacts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tags_select ON public.tags;
CREATE POLICY tags_select ON public.tags FOR SELECT
  USING ((SELECT public.app_is_active()));

DROP POLICY IF EXISTS tags_write ON public.tags;
CREATE POLICY tags_write ON public.tags FOR ALL
  USING ((SELECT public.app_is_active()) AND (SELECT public.app_role()) <> 'hr')
  WITH CHECK ((SELECT public.app_is_active()) AND (SELECT public.app_role()) <> 'hr');

DROP POLICY IF EXISTS lead_tags_select ON public.lead_tags;
CREATE POLICY lead_tags_select ON public.lead_tags FOR SELECT
  USING ((SELECT public.app_is_active()) AND public.can_access_lead(lead_id));

DROP POLICY IF EXISTS lead_tags_write ON public.lead_tags;
CREATE POLICY lead_tags_write ON public.lead_tags FOR ALL
  USING ((SELECT public.app_is_active()) AND public.can_access_lead(lead_id))
  WITH CHECK ((SELECT public.app_is_active()) AND public.can_access_lead(lead_id));

DROP POLICY IF EXISTS client_tags_select ON public.client_tags;
CREATE POLICY client_tags_select ON public.client_tags FOR SELECT
  USING ((SELECT public.app_is_active()) AND public.can_access_client(client_id));

DROP POLICY IF EXISTS client_tags_write ON public.client_tags;
CREATE POLICY client_tags_write ON public.client_tags FOR ALL
  USING ((SELECT public.app_is_active()) AND public.can_access_client(client_id))
  WITH CHECK ((SELECT public.app_is_active()) AND public.can_access_client(client_id));

DROP POLICY IF EXISTS client_contacts_select ON public.client_contacts;
CREATE POLICY client_contacts_select ON public.client_contacts FOR SELECT
  USING ((SELECT public.app_is_active()) AND public.can_access_client(client_id));

DROP POLICY IF EXISTS client_contacts_write ON public.client_contacts;
CREATE POLICY client_contacts_write ON public.client_contacts FOR ALL
  USING ((SELECT public.app_is_active()) AND public.can_access_client(client_id))
  WITH CHECK ((SELECT public.app_is_active()) AND public.can_access_client(client_id));

-- 5. Exclude soft-archived records from KPI & Dashboard RPCs
DROP FUNCTION IF EXISTS public.rpc_deal_stage_summary(uuid, uuid);
CREATE OR REPLACE FUNCTION public.rpc_deal_stage_summary(p_owner_id uuid DEFAULT NULL, p_team_id uuid DEFAULT NULL)
RETURNS TABLE(stage text, deal_count bigint, total_value_paise bigint)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  SELECT
    stage::text,
    COUNT(*)::bigint AS deal_count,
    COALESCE(SUM(value_paise), 0)::bigint AS total_value_paise
  FROM public.deals
  WHERE archived_at IS NULL
    AND (p_owner_id IS NULL OR owner_id = p_owner_id)
    AND (p_team_id IS NULL OR team_id = p_team_id)
  GROUP BY stage;
$$;

CREATE OR REPLACE FUNCTION public.rpc_lead_source_summary(p_handler_id uuid DEFAULT NULL, p_team_id uuid DEFAULT NULL)
RETURNS TABLE(lead_source text, total bigint, hot bigint, warm bigint, cold bigint)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  SELECT
    lead_source,
    COUNT(*)::bigint AS total,
    COUNT(*) FILTER (WHERE status = 'hot')::bigint AS hot,
    COUNT(*) FILTER (WHERE status = 'warm')::bigint AS warm,
    COUNT(*) FILTER (WHERE status = 'cold')::bigint AS cold
  FROM public.leads
  WHERE archived_at IS NULL
    AND (p_handler_id IS NULL OR current_handler_id = p_handler_id)
    AND (p_team_id IS NULL OR team_id = p_team_id)
  GROUP BY lead_source;
$$;

CREATE OR REPLACE FUNCTION public.rpc_sales_work_stats(
  p_employee_id uuid DEFAULT NULL,
  p_team_id uuid DEFAULT NULL,
  p_from_date timestamptz DEFAULT NULL,
  p_to_date timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
AS $$
DECLARE
  v_uploads jsonb;
  v_deals jsonb;
  v_leads jsonb;
  v_clients bigint;
  v_activities jsonb;
  v_meetings jsonb;
  v_proposals bigint;
BEGIN
  SELECT jsonb_build_object(
    'total_rows', COALESCE(SUM(u.total_rows), 0)::bigint,
    'valid_rows', COALESCE(SUM(u.valid_rows), 0)::bigint,
    'duplicate_rows', COALESCE(SUM(u.duplicate_rows), 0)::bigint,
    'failed_rows', COALESCE(SUM(u.failed_rows), 0)::bigint
  )
  INTO v_uploads
  FROM public.lead_uploads u
  WHERE (p_employee_id IS NULL OR u.uploader_id = p_employee_id);

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object('stage', d.stage, 'deal_count', d.cnt, 'total_value_paise', d.val)
    ),
    '[]'::jsonb
  )
  INTO v_deals
  FROM (
    SELECT stage::text AS stage, COUNT(*)::bigint AS cnt, COALESCE(SUM(value_paise), 0)::bigint AS val
    FROM public.deals
    WHERE archived_at IS NULL
      AND (p_employee_id IS NULL OR owner_id = p_employee_id)
      AND (p_team_id IS NULL OR team_id = p_team_id)
    GROUP BY stage
  ) d;

  SELECT jsonb_build_object(
    'total', COUNT(*)::bigint,
    'hot', COUNT(*) FILTER (WHERE status = 'hot')::bigint
  )
  INTO v_leads
  FROM public.leads
  WHERE archived_at IS NULL
    AND (p_employee_id IS NULL OR original_generator_id = p_employee_id);

  SELECT COUNT(*)::bigint
  INTO v_clients
  FROM public.clients
  WHERE archived_at IS NULL
    AND (p_employee_id IS NULL OR original_generator_id = p_employee_id);

  SELECT jsonb_build_object(
    'calls', COUNT(*) FILTER (WHERE activity_type = 'call')::bigint,
    'connected', COUNT(*) FILTER (WHERE activity_type = 'call' AND call_outcome IN ('connected', 'interested'))::bigint,
    'unanswered', COUNT(*) FILTER (WHERE activity_type = 'call' AND call_outcome = 'no_answer')::bigint,
    'follow_ups', COUNT(*) FILTER (WHERE activity_type = 'follow_up')::bigint
  )
  INTO v_activities
  FROM public.activities
  WHERE (p_employee_id IS NULL OR performer_id = p_employee_id)
    AND (p_from_date IS NULL OR work_at >= p_from_date)
    AND (p_to_date IS NULL OR work_at <= p_to_date);

  SELECT jsonb_build_object(
    'scheduled', COUNT(*)::bigint,
    'completed', COUNT(*) FILTER (WHERE status = 'completed')::bigint
  )
  INTO v_meetings
  FROM public.meetings
  WHERE (p_employee_id IS NULL OR organizer_id = p_employee_id)
    AND (p_from_date IS NULL OR scheduled_at >= p_from_date)
    AND (p_to_date IS NULL OR scheduled_at <= p_to_date);

  SELECT COUNT(*)::bigint
  INTO v_proposals
  FROM public.proposals
  WHERE archived_at IS NULL
    AND status <> 'draft'
    AND (p_employee_id IS NULL OR uploaded_by = p_employee_id);

  RETURN jsonb_build_object(
    'uploads', COALESCE(v_uploads, '{"total_rows":0,"valid_rows":0,"duplicate_rows":0,"failed_rows":0}'::jsonb),
    'deal_stages', COALESCE(v_deals, '[]'::jsonb),
    'leads', COALESCE(v_leads, '{"total":0,"hot":0}'::jsonb),
    'clients', COALESCE(v_clients, 0),
    'activities', COALESCE(v_activities, '{"calls":0,"connected":0,"unanswered":0,"follow_ups":0}'::jsonb),
    'meetings', COALESCE(v_meetings, '{"scheduled":0,"completed":0}'::jsonb),
    'proposals_sent', COALESCE(v_proposals, 0)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_hr_dashboard_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
AS $$
DECLARE
  v_profiles jsonb;
  v_open_jobs bigint;
  v_candidates jsonb;
BEGIN
  SELECT jsonb_build_object(
    'total', COUNT(*)::bigint,
    'active', COUNT(*) FILTER (WHERE employment_status = 'active')::bigint,
    'on_notice', COUNT(*) FILTER (WHERE employment_status = 'on_notice')::bigint,
    'exited', COUNT(*) FILTER (WHERE employment_status = 'exited')::bigint
  )
  INTO v_profiles
  FROM public.profiles;

  SELECT COUNT(*)::bigint
  INTO v_open_jobs
  FROM public.job_openings
  WHERE status = 'open';

  SELECT jsonb_build_object(
    'applied', COUNT(*) FILTER (WHERE stage = 'applied')::bigint,
    'screening', COUNT(*) FILTER (WHERE stage = 'screening')::bigint,
    'interview', COUNT(*) FILTER (WHERE stage = 'interview')::bigint,
    'offer', COUNT(*) FILTER (WHERE stage = 'offer')::bigint,
    'joined', COUNT(*) FILTER (WHERE stage = 'joined')::bigint,
    'rejected', COUNT(*) FILTER (WHERE stage = 'rejected')::bigint
  )
  INTO v_candidates
  FROM public.candidates
  WHERE archived_at IS NULL;

  RETURN jsonb_build_object(
    'profiles', COALESCE(v_profiles, '{"total":0,"active":0,"on_notice":0,"exited":0}'::jsonb),
    'open_job_openings', COALESCE(v_open_jobs, 0),
    'candidates', COALESCE(v_candidates, '{"applied":0,"screening":0,"interview":0,"offer":0,"joined":0,"rejected":0}'::jsonb)
  );
END;
$$;
