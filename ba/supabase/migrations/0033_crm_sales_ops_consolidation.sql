-- ============================================================================
-- Esperance Operating System (EOS V1.1)
-- Migration 0033: CRM, Sales, Commercial Onboarding, Projects, Comments & Reminders Consolidation
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Projects (Linked to Clients, Deals, Managers, Teams & Work Items)
-- ----------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.project_code_seq START 1;

CREATE OR REPLACE FUNCTION public.generate_project_code()
RETURNS TEXT
LANGUAGE sql
AS $$
  SELECT 'ESP-P-' || lpad(nextval('public.project_code_seq')::text, 6, '0');
$$;

CREATE TABLE IF NOT EXISTS public.projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_code TEXT NOT NULL UNIQUE DEFAULT public.generate_project_code(),
  client_id UUID NOT NULL REFERENCES public.clients(id),
  deal_id UUID REFERENCES public.deals(id) ON DELETE SET NULL,
  manager_id UUID NOT NULL REFERENCES public.profiles(id),
  team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 200),
  scope_summary TEXT,
  requirements_summary TEXT,
  deliverables_summary TEXT,
  status TEXT NOT NULL DEFAULT 'planning' CHECK (
    status IN ('planning', 'active', 'in_review', 'delivered', 'completed', 'on_hold', 'cancelled')
  ),
  start_date DATE,
  due_date DATE,
  completed_at TIMESTAMPTZ,
  delivery_notes TEXT,
  attachment_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
  archived_at TIMESTAMPTZ,
  archived_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_projects_dates CHECK (due_date IS NULL OR start_date IS NULL OR due_date >= start_date)
);

-- Prevent duplicate active project creation for the same commercial deal while permitting
-- multiple legitimate projects/engagements for the same client.
CREATE UNIQUE INDEX IF NOT EXISTS uq_projects_active_deal
  ON public.projects(deal_id)
  WHERE deal_id IS NOT NULL AND archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_projects_client ON public.projects(client_id) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_projects_manager ON public.projects(manager_id, status) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_projects_team ON public.projects(team_id) WHERE archived_at IS NULL;

DROP TRIGGER IF EXISTS trg_projects_updated_at ON public.projects;
CREATE TRIGGER trg_projects_updated_at
  BEFORE UPDATE ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

-- Link work_items to projects (so project tasks ARE first-class work_items on Board/Planner/Reviews)
ALTER TABLE public.work_items
  ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_work_items_project ON public.work_items(project_id, list_key) WHERE archived_at IS NULL;

ALTER TABLE public.work_items DROP CONSTRAINT IF EXISTS work_items_related_entity_type_check;
ALTER TABLE public.work_items
  ADD CONSTRAINT work_items_related_entity_type_check
  CHECK (related_entity_type IS NULL OR related_entity_type IN ('lead', 'client', 'deal', 'meeting', 'project'));

ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS projects_select ON public.projects;
CREATE POLICY projects_select ON public.projects FOR SELECT
  USING (
    public.app_is_active() AND (
      public.app_role() IN ('admin', 'ops_manager')
      OR manager_id = auth.uid()
      OR created_by = auth.uid()
      OR (public.app_role() = 'manager' AND team_id IS NOT NULL AND team_id = public.app_team_id())
      OR public.can_access_client(client_id)
      OR EXISTS (
        SELECT 1 FROM public.work_items w
        WHERE w.project_id = projects.id
          AND w.owner_id = auth.uid()
          AND w.archived_at IS NULL
      )
    )
  );

DROP POLICY IF EXISTS projects_insert ON public.projects;
CREATE POLICY projects_insert ON public.projects FOR INSERT
  WITH CHECK (
    public.app_is_active()
    AND created_by = auth.uid()
    AND (
      public.app_role() IN ('admin', 'ops_manager', 'manager')
    )
  );

DROP POLICY IF EXISTS projects_update ON public.projects;
CREATE POLICY projects_update ON public.projects FOR UPDATE
  USING (
    public.app_is_active() AND (
      public.app_role() IN ('admin', 'ops_manager')
      OR manager_id = auth.uid()
      OR (public.app_role() = 'manager' AND team_id IS NOT NULL AND team_id = public.app_team_id())
    )
  );

-- Extend work_items policies so Project Managers can assign and track tasks on their projects
DROP POLICY IF EXISTS work_items_select ON public.work_items;
CREATE POLICY work_items_select ON public.work_items FOR SELECT
  USING (
    (SELECT public.app_is_active()) AND (
      owner_id = (SELECT auth.uid())
      OR created_by = (SELECT auth.uid())
      OR reviewer_id = (SELECT auth.uid())
      OR (
        NOT is_private AND (
          (SELECT public.app_role()) IN ('admin', 'ops_manager')
          OR public.is_my_report(owner_id)
          OR (
            project_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM public.projects p
              WHERE p.id = work_items.project_id
                AND (p.manager_id = (SELECT auth.uid()) OR public.app_role() IN ('admin', 'ops_manager'))
                AND p.archived_at IS NULL
            )
          )
        )
      )
    )
  );

DROP POLICY IF EXISTS work_items_insert ON public.work_items;
CREATE POLICY work_items_insert ON public.work_items FOR INSERT
  WITH CHECK (
    (SELECT public.app_is_active())
    AND created_by = (SELECT auth.uid())
    AND (
      owner_id = (SELECT auth.uid())
      OR (SELECT public.app_role()) IN ('admin', 'ops_manager')
      OR public.is_my_report(owner_id)
      OR (
        project_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.projects p
          WHERE p.id = work_items.project_id
            AND p.manager_id = (SELECT auth.uid())
            AND p.archived_at IS NULL
        )
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 2. Unified Entity Comments (Leads, Clients, Deals, Proposals, Projects)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.entity_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type TEXT NOT NULL CHECK (entity_type IN ('lead', 'client', 'deal', 'proposal', 'project')),
  entity_id UUID NOT NULL,
  author_id UUID NOT NULL REFERENCES public.profiles(id),
  body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
  edited_at TIMESTAMPTZ,
  archived_at TIMESTAMPTZ,
  archived_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_entity_comments_lookup
  ON public.entity_comments(entity_type, entity_id, created_at DESC)
  WHERE archived_at IS NULL;

DROP TRIGGER IF EXISTS trg_entity_comments_updated_at ON public.entity_comments;
CREATE TRIGGER trg_entity_comments_updated_at
  BEFORE UPDATE ON public.entity_comments
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

CREATE OR REPLACE FUNCTION public.can_access_crm_entity(p_entity_type TEXT, p_entity_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_client_id UUID;
BEGIN
  IF public.app_role() IN ('admin', 'ops_manager') THEN
    RETURN true;
  END IF;

  IF p_entity_type = 'lead' THEN
    RETURN EXISTS (SELECT 1 FROM public.leads l WHERE l.id = p_entity_id AND public.can_access_lead(l.id));
  ELSIF p_entity_type = 'client' THEN
    RETURN public.can_access_client(p_entity_id);
  ELSIF p_entity_type = 'deal' THEN
    SELECT client_id INTO v_client_id FROM public.deals WHERE id = p_entity_id;
    RETURN v_client_id IS NOT NULL AND public.can_access_client(v_client_id) AND public.app_role() <> 'sdr' AND public.app_role() <> 'hr';
  ELSIF p_entity_type = 'proposal' THEN
    SELECT client_id INTO v_client_id FROM public.proposals WHERE id = p_entity_id;
    RETURN v_client_id IS NOT NULL AND public.can_access_client(v_client_id) AND public.app_role() <> 'sdr' AND public.app_role() <> 'hr';
  ELSIF p_entity_type = 'project' THEN
    RETURN EXISTS (
      SELECT 1 FROM public.projects p
      WHERE p.id = p_entity_id
        AND (
          p.manager_id = auth.uid()
          OR (public.app_role() = 'manager' AND p.team_id = public.app_team_id())
          OR public.can_access_client(p.client_id)
          OR EXISTS (SELECT 1 FROM public.work_items w WHERE w.project_id = p.id AND w.owner_id = auth.uid() AND w.archived_at IS NULL)
        )
    );
  END IF;
  RETURN false;
END;
$$;

ALTER TABLE public.entity_comments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS entity_comments_select ON public.entity_comments;
CREATE POLICY entity_comments_select ON public.entity_comments FOR SELECT
  USING (public.app_is_active() AND archived_at IS NULL AND public.can_access_crm_entity(entity_type, entity_id));

DROP POLICY IF EXISTS entity_comments_insert ON public.entity_comments;
CREATE POLICY entity_comments_insert ON public.entity_comments FOR INSERT
  WITH CHECK (
    public.app_is_active()
    AND author_id = auth.uid()
    AND public.can_access_crm_entity(entity_type, entity_id)
  );

DROP POLICY IF EXISTS entity_comments_update ON public.entity_comments;
CREATE POLICY entity_comments_update ON public.entity_comments FOR UPDATE
  USING (public.app_is_active() AND (author_id = auth.uid() OR public.app_role() = 'admin'))
  WITH CHECK (public.app_is_active() AND public.can_access_crm_entity(entity_type, entity_id));

-- Author, target and creation time are immutable; only body/edited_at/archive fields change.
CREATE OR REPLACE FUNCTION public.tg_entity_comments_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.author_id <> OLD.author_id OR NEW.entity_type <> OLD.entity_type
     OR NEW.entity_id <> OLD.entity_id OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'Comment author, target and creation time cannot be changed' USING ERRCODE = '42501';
  END IF;
  IF NEW.body <> OLD.body AND OLD.author_id <> auth.uid() AND auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'Only the author can edit a comment' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_entity_comments_immutable ON public.entity_comments;
CREATE TRIGGER trg_entity_comments_immutable
  BEFORE UPDATE ON public.entity_comments
  FOR EACH ROW EXECUTE FUNCTION public.tg_entity_comments_immutable();

-- ----------------------------------------------------------------------------
-- 3. Unified Reminders Table (Follow-ups, Deal/Project Reminders, Planner Sync)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id),
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  related_entity_type TEXT NOT NULL CHECK (related_entity_type IN ('lead', 'client', 'deal', 'proposal', 'project', 'meeting')),
  related_entity_id UUID NOT NULL,
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 200),
  notes TEXT,
  remind_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'snoozed', 'completed', 'cancelled')),
  snoozed_until TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  notified_at TIMESTAMPTZ,
  transfer_id UUID REFERENCES public.client_transfers(id) ON DELETE SET NULL,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reminders_owner_due
  ON public.reminders(owner_id, status, remind_at)
  WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_reminders_entity
  ON public.reminders(related_entity_type, related_entity_id)
  WHERE archived_at IS NULL;

DROP TRIGGER IF EXISTS trg_reminders_updated_at ON public.reminders;
CREATE TRIGGER trg_reminders_updated_at
  BEFORE UPDATE ON public.reminders
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

ALTER TABLE public.reminders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS reminders_select ON public.reminders;
CREATE POLICY reminders_select ON public.reminders FOR SELECT
  USING (
    public.app_is_active() AND archived_at IS NULL AND (
      owner_id = auth.uid()
      OR created_by = auth.uid()
      OR public.app_role() IN ('admin', 'ops_manager')
      OR public.is_my_report(owner_id)
    )
  );

DROP POLICY IF EXISTS reminders_insert ON public.reminders;
CREATE POLICY reminders_insert ON public.reminders FOR INSERT
  WITH CHECK (
    public.app_is_active()
    AND created_by = auth.uid()
    AND (
      owner_id = auth.uid()
      OR public.app_role() IN ('admin', 'ops_manager')
      OR public.is_my_report(owner_id)
    )
  );

DROP POLICY IF EXISTS reminders_update ON public.reminders;
CREATE POLICY reminders_update ON public.reminders FOR UPDATE
  USING (
    public.app_is_active() AND (
      owner_id = auth.uid()
      OR created_by = auth.uid()
      OR public.app_role() IN ('admin', 'ops_manager')
      OR public.is_my_report(owner_id)
    )
  );

DROP POLICY IF EXISTS reminders_delete ON public.reminders;
CREATE POLICY reminders_delete ON public.reminders FOR DELETE
  USING (
    public.app_is_active() AND (
      owner_id = auth.uid()
      OR created_by = auth.uid()
      OR public.app_role() = 'admin'
    )
  );

-- ----------------------------------------------------------------------------
-- 4. Attachment Columns & Private File Access Hardening (CRM / Sales / Transfers)
-- ----------------------------------------------------------------------------
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS attachment_ids UUID[] NOT NULL DEFAULT '{}'::uuid[];
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS attachment_ids UUID[] NOT NULL DEFAULT '{}'::uuid[];
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS attachment_ids UUID[] NOT NULL DEFAULT '{}'::uuid[];
ALTER TABLE public.meetings ADD COLUMN IF NOT EXISTS attachment_ids UUID[] NOT NULL DEFAULT '{}'::uuid[];
ALTER TABLE public.proposals ADD COLUMN IF NOT EXISTS file_id UUID REFERENCES public.files(id) ON DELETE SET NULL;
ALTER TABLE public.client_terms ADD COLUMN IF NOT EXISTS file_id UUID REFERENCES public.files(id) ON DELETE SET NULL;

DROP POLICY IF EXISTS files_select ON public.files;
CREATE POLICY files_select ON public.files FOR SELECT
  USING (
    public.app_is_active() AND (
      public.app_role() = 'admin'
      OR (bucket_scope = 'hr_confidential' AND public.app_role() = 'hr')
      OR (bucket_scope = 'private' AND (owner_id = auth.uid() OR public.app_role() = 'ops_manager'))
      OR owner_id = auth.uid()
      OR (
        bucket_scope <> 'hr_confidential' AND (
          EXISTS (
            SELECT 1 FROM public.work_items w
            WHERE w.attachment_ids @> ARRAY[files.id]
              AND w.owner_id = files.owner_id
              AND w.archived_at IS NULL
              AND (w.reviewer_id = auth.uid() OR w.created_by = auth.uid() OR public.is_my_report(w.owner_id))
          )
          OR EXISTS (
            SELECT 1 FROM public.work_item_submissions s
              JOIN public.work_items w ON w.id = s.work_item_id
            WHERE s.attachment_ids @> ARRAY[files.id]
              AND s.submitted_by = files.owner_id
              AND (w.reviewer_id = auth.uid() OR w.created_by = auth.uid() OR s.decided_by = auth.uid())
          )
          OR (entity_type IN ('lead', 'client', 'deal', 'proposal', 'project') AND entity_id IS NOT NULL AND public.can_access_crm_entity(entity_type, entity_id))
          OR EXISTS (
            SELECT 1 FROM public.client_transfers t
            WHERE t.supporting_file_ids @> ARRAY[files.id]
              AND (
                t.from_handler_id = auth.uid() OR t.to_handler_id = auth.uid()
                OR public.is_my_report(t.from_handler_id) OR public.is_my_report(t.to_handler_id)
              )
          )
        )
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 5. Active-Only Lead Duplicate Index & Archived Proposal / Stats Hardening
-- ----------------------------------------------------------------------------
DROP INDEX IF EXISTS public.uq_leads_fingerprint;
CREATE UNIQUE INDEX IF NOT EXISTS uq_leads_fingerprint
  ON public.leads(duplicate_fingerprint)
  WHERE duplicate_fingerprint IS NOT NULL AND archived_at IS NULL;

CREATE OR REPLACE FUNCTION public.rpc_existing_lead_fingerprints(p_fingerprints TEXT[])
RETURNS TABLE (duplicate_fingerprint TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.app_is_active()
     OR public.app_role() NOT IN ('admin', 'ops_manager', 'manager', 'sdr', 'bdm', 'sales') THEN
    RAISE EXCEPTION 'Not authorized to check lead duplicates' USING ERRCODE = '42501';
  END IF;
  IF coalesce(array_length(p_fingerprints, 1), 0) > 1000 THEN
    RAISE EXCEPTION 'At most 1000 fingerprints per call' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT l.duplicate_fingerprint
  FROM public.leads l
  WHERE l.archived_at IS NULL
    AND l.duplicate_fingerprint = ANY (p_fingerprints);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_won_deals_by_owner(p_owner_ids UUID[])
RETURNS TABLE (owner_id UUID, deals_won BIGINT, won_value_paise NUMERIC)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT d.owner_id, count(*)::BIGINT, COALESCE(sum(d.value_paise), 0)::NUMERIC
  FROM public.deals d
  WHERE d.stage = 'won'
    AND d.archived_at IS NULL
    AND d.owner_id = ANY (p_owner_ids)
  GROUP BY d.owner_id;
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
SET search_path = public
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
  WHERE (p_employee_id IS NULL OR u.uploader_id = p_employee_id)
    AND (p_from_date IS NULL OR u.created_at >= p_from_date)
    AND (p_to_date IS NULL OR u.created_at <= p_to_date);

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
      AND (p_from_date IS NULL OR created_at >= p_from_date)
      AND (p_to_date IS NULL OR created_at <= p_to_date)
    GROUP BY stage
  ) d;

  SELECT jsonb_build_object(
    'total', COUNT(*)::bigint,
    'hot', COUNT(*) FILTER (WHERE status = 'hot')::bigint
  )
  INTO v_leads
  FROM public.leads
  WHERE archived_at IS NULL
    AND (p_employee_id IS NULL OR original_generator_id = p_employee_id)
    AND (p_team_id IS NULL OR team_id = p_team_id)
    AND (p_from_date IS NULL OR created_at >= p_from_date)
    AND (p_to_date IS NULL OR created_at <= p_to_date);

  SELECT COUNT(*)::bigint
  INTO v_clients
  FROM public.clients
  WHERE archived_at IS NULL
    AND (p_employee_id IS NULL OR original_generator_id = p_employee_id)
    AND (p_team_id IS NULL OR team_id = p_team_id)
    AND (p_from_date IS NULL OR created_at >= p_from_date)
    AND (p_to_date IS NULL OR created_at <= p_to_date);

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
    AND (p_employee_id IS NULL OR uploaded_by = p_employee_id)
    AND (p_from_date IS NULL OR COALESCE(sent_at, created_at) >= p_from_date)
    AND (p_to_date IS NULL OR COALESCE(sent_at, created_at) <= p_to_date);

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

-- ----------------------------------------------------------------------------
-- 6. Transactional RPC Upgrades: Transfer Ownership (+ Deals/Reminders) & Onboarding Activation
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_accept_client_transfer(
  p_transfer_id UUID,
  p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_transfer public.client_transfers%ROWTYPE;
  v_lead public.leads%ROWTYPE;
  v_recipient public.profiles%ROWTYPE;
  v_actor public.profiles%ROWTYPE;
  v_prev_handler UUID;
  v_prev_team UUID;
  v_new_team UUID;
BEGIN
  SELECT * INTO v_actor FROM public.profiles WHERE id = p_actor_id;
  IF NOT FOUND OR v_actor.employment_status NOT IN ('active', 'on_notice') THEN
    RAISE EXCEPTION 'Actor account is not active';
  END IF;

  SELECT * INTO v_transfer FROM public.client_transfers WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transfer record not found';
  END IF;
  IF v_transfer.status <> 'pending_acceptance' THEN
    RAISE EXCEPTION 'Transfer is in status %, expected pending_acceptance', v_transfer.status;
  END IF;
  IF v_transfer.to_handler_id <> p_actor_id AND v_actor.role NOT IN ('admin', 'ops_manager') THEN
    RAISE EXCEPTION 'Only the requested recipient or Admin/Ops Manager can accept this transfer';
  END IF;

  SELECT * INTO v_lead FROM public.leads WHERE id = v_transfer.lead_id FOR UPDATE;
  IF v_lead.current_handler_id <> v_transfer.from_handler_id THEN
    RAISE EXCEPTION 'Lead ownership changed concurrently; transfer is no longer valid';
  END IF;

  SELECT * INTO v_recipient FROM public.profiles WHERE id = v_transfer.to_handler_id;
  IF NOT FOUND OR v_recipient.employment_status NOT IN ('active', 'on_notice') THEN
    RAISE EXCEPTION 'Recipient account is not active';
  END IF;
  IF v_recipient.role NOT IN ('manager', 'bdm', 'sales', 'ops_manager', 'admin') THEN
    RAISE EXCEPTION 'Recipient role % is not eligible to receive client ownership', v_recipient.role;
  END IF;

  v_prev_handler := v_lead.current_handler_id;
  v_prev_team := v_lead.team_id;
  v_new_team := COALESCE(v_transfer.to_team_id, v_recipient.team_id, v_lead.team_id);

  UPDATE public.leads
  SET current_handler_id = v_transfer.to_handler_id,
      team_id = v_new_team,
      workflow_status = CASE WHEN workflow_status IN ('new', 'disqualified') THEN 'assigned' ELSE workflow_status END,
      next_follow_up_at = COALESCE(v_transfer.follow_up_at, next_follow_up_at),
      updated_at = now()
  WHERE id = v_lead.id;

  -- Also transfer open commercial deals on that lead/client to the new owner so permissions match.
  UPDATE public.deals
  SET owner_id = v_transfer.to_handler_id,
      team_id = v_new_team,
      updated_at = now()
  WHERE archived_at IS NULL
    AND stage NOT IN ('won', 'lost')
    AND (lead_id = v_lead.id OR (v_transfer.client_id IS NOT NULL AND client_id = v_transfer.client_id));

  -- Reassign pending/snoozed reminders attached to this lead or client so the previous owner does not keep them.
  UPDATE public.reminders
  SET owner_id = v_transfer.to_handler_id,
      transfer_id = v_transfer.id,
      updated_at = now()
  WHERE archived_at IS NULL
    AND status IN ('pending', 'snoozed')
    AND (
      (related_entity_type = 'lead' AND related_entity_id = v_lead.id)
      OR (v_transfer.client_id IS NOT NULL AND related_entity_type = 'client' AND related_entity_id = v_transfer.client_id)
    );

  UPDATE public.client_transfers
  SET status = 'accepted',
      accepted_by = p_actor_id,
      accepted_at = now(),
      updated_at = now()
  WHERE id = v_transfer.id;

  INSERT INTO public.lead_assignments (
    lead_id, client_id, previous_handler_id, new_handler_id,
    previous_team_id, new_team_id, transfer_id, assigned_by,
    assignment_reason, is_override, created_by
  ) VALUES (
    v_lead.id, v_transfer.client_id, v_prev_handler, v_transfer.to_handler_id,
    v_prev_team, v_new_team, v_transfer.id, p_actor_id,
    v_transfer.reason, v_transfer.is_admin_override, p_actor_id
  );

  INSERT INTO public.audit_log (
    actor_id, actor_role, action, entity_type, entity_id, reason, before_data, after_data
  ) VALUES (
    p_actor_id,
    v_actor.role,
    'transfer.accepted',
    'client_transfer',
    v_transfer.id,
    v_transfer.reason,
    jsonb_build_object('current_handler_id', v_prev_handler, 'team_id', v_prev_team, 'status', v_transfer.status),
    jsonb_build_object('current_handler_id', v_transfer.to_handler_id, 'team_id', v_new_team, 'status', 'accepted')
  );

  RETURN jsonb_build_object(
    'transfer_id', v_transfer.id,
    'lead_id', v_lead.id,
    'client_id', v_transfer.client_id,
    'new_handler_id', v_transfer.to_handler_id,
    'new_team_id', v_new_team
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_activate_client_onboarding(
  p_client_id UUID,
  p_deal_id UUID,
  p_actor_id UUID,
  p_gstin TEXT,
  p_billing_address TEXT,
  p_delivery_contact_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_client public.clients%ROWTYPE;
  v_deal public.deals%ROWTYPE;
  v_actor public.profiles%ROWTYPE;
  v_service_count INTEGER;
  v_terms_count INTEGER;
BEGIN
  SELECT * INTO v_actor FROM public.profiles WHERE id = p_actor_id;
  IF NOT FOUND OR v_actor.employment_status NOT IN ('active', 'on_notice') THEN
    RAISE EXCEPTION 'Actor account is not active';
  END IF;

  IF v_actor.role NOT IN ('admin', 'ops_manager', 'bdm', 'sales', 'manager') THEN
    RAISE EXCEPTION 'Role % is not authorized to finalize client onboarding', v_actor.role;
  END IF;

  SELECT * INTO v_client FROM public.clients WHERE id = p_client_id AND archived_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active client record not found';
  END IF;

  IF v_client.status = 'active' AND v_client.onboarding_status IN ('awaiting_handover', 'completed') THEN
    RAISE EXCEPTION 'Client % is already commercially activated', v_client.client_code;
  END IF;

  SELECT * INTO v_deal FROM public.deals WHERE id = p_deal_id AND archived_at IS NULL FOR UPDATE;
  IF NOT FOUND OR v_deal.client_id <> p_client_id THEN
    RAISE EXCEPTION 'Active deal does not belong to client';
  END IF;

  IF v_deal.stage <> 'won' THEN
    RAISE EXCEPTION 'Final onboarding requires a Won deal (current stage: %)', v_deal.stage;
  END IF;

  SELECT COUNT(*) INTO v_service_count
  FROM public.client_services
  WHERE client_id = p_client_id AND deal_id = p_deal_id;
  IF v_service_count = 0 THEN
    RAISE EXCEPTION 'At least one standard or custom service must be confirmed before activation';
  END IF;

  SELECT COUNT(*) INTO v_terms_count
  FROM public.client_terms
  WHERE client_id = p_client_id AND deal_id = p_deal_id;
  IF v_terms_count = 0 THEN
    RAISE EXCEPTION 'Terms acceptance must be recorded before client activation';
  END IF;

  UPDATE public.clients
  SET status = 'active',
      onboarding_status = 'awaiting_handover',
      gstin = COALESCE(NULLIF(trim(p_gstin), ''), gstin),
      billing_address = COALESCE(NULLIF(trim(p_billing_address), ''), billing_address),
      onboarded_by = p_actor_id,
      onboarded_at = now(),
      delivery_contact_id = p_delivery_contact_id,
      updated_at = now()
  WHERE id = p_client_id;

  INSERT INTO public.audit_log (
    actor_id, actor_role, action, entity_type, entity_id, before_data, after_data
  ) VALUES (
    p_actor_id, v_actor.role, 'client.onboarding_activated', 'client', p_client_id,
    jsonb_build_object('status', v_client.status, 'onboarding_status', v_client.onboarding_status),
    jsonb_build_object('deal_id', p_deal_id, 'status', 'active', 'onboarding_status', 'awaiting_handover')
  );

  RETURN jsonb_build_object(
    'client_id', p_client_id,
    'client_code', v_client.client_code,
    'status', 'active',
    'onboarding_status', 'awaiting_handover'
  );
END;
$$;

-- v_client_attribution is intentionally NOT replaced here: the 0005 definition carries the
-- row-level filter (can_access_client / previous handler / HR exclusion) and the client_id column
-- that client.service.ts and record-ref.service.ts depend on.

GRANT SELECT ON public.projects, public.entity_comments, public.reminders TO authenticated;
GRANT INSERT, UPDATE ON public.projects, public.entity_comments, public.reminders TO authenticated;
GRANT DELETE ON public.reminders TO authenticated;
REVOKE ALL ON FUNCTION public.can_access_crm_entity(TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_crm_entity(TEXT, UUID) TO authenticated;
