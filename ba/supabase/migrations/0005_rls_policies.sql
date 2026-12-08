-- ============================================================================
-- Esperance Operating System (EOS V1.1)
-- Migration 0005: Row Level Security (Deny-by-Default) & Auth Helper Functions
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Security-Definer Authorization Helpers (non-recursive)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.app_user_id()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.app_role()
RETURNS public.app_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.app_team_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT team_id FROM public.profiles WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.app_is_active()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT employment_status IN ('active', 'on_notice') FROM public.profiles WHERE id = auth.uid()),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.is_my_report(target_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH RECURSIVE hierarchy AS (
    SELECT id, reporting_manager_id, 1 AS depth
    FROM public.profiles
    WHERE reporting_manager_id = auth.uid()
    UNION ALL
    SELECT p.id, p.reporting_manager_id, h.depth + 1
    FROM public.profiles p
    INNER JOIN hierarchy h ON p.reporting_manager_id = h.id
    WHERE h.depth < 8
  )
  SELECT EXISTS (SELECT 1 FROM hierarchy WHERE id = target_user_id);
$$;

CREATE OR REPLACE FUNCTION public.can_manage_team(p_team_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.app_is_active() AND (
    public.app_role() IN ('admin', 'ops_manager')
    OR (
      public.app_role() = 'manager'
      AND (
        p_team_id = public.app_team_id()
        OR EXISTS (SELECT 1 FROM public.teams t WHERE t.id = p_team_id AND t.manager_id = auth.uid())
      )
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_lead(p_lead_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.app_is_active() AND EXISTS (
    SELECT 1
    FROM public.leads l
    WHERE l.id = p_lead_id
      AND public.app_role() <> 'hr'
      AND (
        public.app_role() IN ('admin', 'ops_manager')
        OR l.current_handler_id = auth.uid()
        OR (public.app_role() = 'manager' AND public.can_manage_team(l.team_id))
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_client(p_client_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.app_is_active() AND EXISTS (
    SELECT 1
    FROM public.clients c
    WHERE c.id = p_client_id
      AND public.app_role() <> 'hr'
      AND (
        public.app_role() IN ('admin', 'ops_manager')
        OR c.current_handler_id = auth.uid()
        OR (public.app_role() = 'manager' AND public.can_manage_team(c.team_id))
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_approve_transfer(p_transfer_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.app_is_active() AND EXISTS (
    SELECT 1
    FROM public.client_transfers ct
    JOIN public.leads l ON l.id = ct.lead_id
    WHERE ct.id = p_transfer_id
      AND ct.status = 'pending_approval'
      AND (
        public.app_role() IN ('admin', 'ops_manager')
        OR (
          public.app_role() = 'manager'
          AND (public.can_manage_team(l.team_id) OR public.is_my_report(ct.from_handler_id))
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_employee_document(p_document_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.app_is_active() AND EXISTS (
    SELECT 1
    FROM public.employee_documents d
    WHERE d.id = p_document_id
      AND (
        public.app_role() IN ('admin', 'hr')
        OR d.employee_id = auth.uid()
      )
  );
$$;

-- Limited attribution view for SDRs and previous handlers (no commercial values/GSTIN/proposals)
CREATE OR REPLACE VIEW public.v_client_attribution AS
SELECT
  c.id AS client_id,
  c.client_code,
  c.lead_id,
  c.company_name,
  c.status,
  c.onboarding_status,
  c.original_generator_id,
  c.current_handler_id,
  c.team_id,
  c.created_at
FROM public.clients c
WHERE public.app_is_active()
  AND public.app_role() <> 'hr'
  AND (
    public.can_access_client(c.id)
    OR c.original_generator_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.lead_assignments la
      WHERE la.lead_id = c.lead_id AND la.previous_handler_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- Enable RLS on ALL Business Tables (Deny-by-Default)
-- ----------------------------------------------------------------------------

DO $$
DECLARE
  tbl TEXT;
  tables TEXT[] := ARRAY[
    'teams', 'profiles', 'user_invitations', 'lead_uploads', 'activity_uploads',
    'import_staging_rows', 'leads', 'clients', 'client_requirements',
    'client_transfers', 'lead_assignments', 'meetings', 'activities',
    'deals', 'proposals', 'services', 'client_services', 'terms_templates',
    'client_terms', 'working_calendars', 'daily_updates', 'daily_update_revisions',
    'kpi_definitions', 'targets', 'kpi_snapshots', 'job_openings', 'candidates',
    'interviews', 'employee_documents', 'employee_private', 'joining_checklists',
    'files', 'notifications', 'notification_outbox', 'audit_log',
    'application_settings', 'job_execution_history'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- Policies: Teams & Profiles
-- ----------------------------------------------------------------------------

CREATE POLICY teams_select ON public.teams FOR SELECT
  USING (public.app_is_active());

CREATE POLICY teams_admin_write ON public.teams FOR ALL
  USING (public.app_is_active() AND public.app_role() = 'admin')
  WITH CHECK (public.app_is_active() AND public.app_role() = 'admin');

CREATE POLICY profiles_select ON public.profiles FOR SELECT
  USING (
    public.app_is_active() AND (
      public.app_role() IN ('admin', 'hr', 'ops_manager')
      OR id = auth.uid()
      OR team_id = public.app_team_id()
      OR public.is_my_report(id)
    )
  );

CREATE POLICY profiles_admin_hr_insert ON public.profiles FOR INSERT
  WITH CHECK (public.app_is_active() AND public.app_role() IN ('admin', 'hr'));

CREATE POLICY profiles_admin_update ON public.profiles FOR UPDATE
  USING (
    public.app_is_active() AND (
      public.app_role() = 'admin'
      OR (public.app_role() = 'hr' AND role <> 'admin')
      OR id = auth.uid()
    )
  )
  WITH CHECK (
    public.app_is_active() AND (
      public.app_role() = 'admin'
      OR (public.app_role() = 'hr' AND role <> 'admin')
      OR id = auth.uid()
    )
  );

CREATE POLICY invitations_select ON public.user_invitations FOR SELECT
  USING (public.app_is_active() AND public.app_role() IN ('admin', 'hr'));

CREATE POLICY invitations_write ON public.user_invitations FOR ALL
  USING (public.app_is_active() AND public.app_role() IN ('admin', 'hr'))
  WITH CHECK (public.app_is_active() AND public.app_role() IN ('admin', 'hr'));

-- ----------------------------------------------------------------------------
-- Policies: Leads, Clients, Requirements, Transfers, Assignments
-- ----------------------------------------------------------------------------

CREATE POLICY leads_select ON public.leads FOR SELECT
  USING (public.can_access_lead(id));

CREATE POLICY leads_insert ON public.leads FOR INSERT
  WITH CHECK (
    public.app_is_active()
    AND public.app_role() IN ('admin', 'ops_manager', 'manager', 'sdr', 'sales')
    AND (public.app_role() IN ('admin', 'ops_manager') OR current_handler_id = auth.uid() OR public.can_manage_team(team_id))
  );

CREATE POLICY leads_update ON public.leads FOR UPDATE
  USING (public.can_access_lead(id))
  WITH CHECK (public.can_access_lead(id));

CREATE POLICY clients_select ON public.clients FOR SELECT
  USING (public.can_access_client(id));

CREATE POLICY clients_insert ON public.clients FOR INSERT
  WITH CHECK (
    public.app_is_active()
    AND public.app_role() IN ('admin', 'ops_manager', 'manager', 'sdr', 'bdm', 'sales')
  );

CREATE POLICY clients_update ON public.clients FOR UPDATE
  USING (
    public.can_access_client(id)
    AND public.app_role() IN ('admin', 'ops_manager', 'manager', 'bdm', 'sales', 'sdr')
  )
  WITH CHECK (public.can_access_client(id));

CREATE POLICY client_requirements_select ON public.client_requirements FOR SELECT
  USING (public.can_access_client(client_id));

CREATE POLICY client_requirements_write ON public.client_requirements FOR ALL
  USING (public.can_access_client(client_id))
  WITH CHECK (public.can_access_client(client_id));

CREATE POLICY transfers_select ON public.client_transfers FOR SELECT
  USING (
    public.app_is_active() AND public.app_role() <> 'hr' AND (
      public.app_role() IN ('admin', 'ops_manager')
      OR from_handler_id = auth.uid()
      OR to_handler_id = auth.uid()
      OR initiated_by = auth.uid()
      OR public.can_approve_transfer(id)
      OR (public.app_role() = 'manager' AND public.can_manage_team(to_team_id))
    )
  );

CREATE POLICY transfers_insert ON public.client_transfers FOR INSERT
  WITH CHECK (
    public.app_is_active()
    AND public.app_role() IN ('admin', 'ops_manager', 'manager', 'sdr', 'bdm', 'sales')
    AND (
      public.app_role() IN ('admin', 'ops_manager')
      OR from_handler_id = auth.uid()
      OR public.can_access_lead(lead_id)
    )
  );

CREATE POLICY transfers_update ON public.client_transfers FOR UPDATE
  USING (
    public.app_is_active() AND (
      public.app_role() IN ('admin', 'ops_manager')
      OR public.can_approve_transfer(id)
      OR to_handler_id = auth.uid()
      OR (initiated_by = auth.uid() AND status IN ('pending_approval', 'pending_acceptance'))
    )
  );

CREATE POLICY assignments_select ON public.lead_assignments FOR SELECT
  USING (
    public.app_is_active() AND public.app_role() <> 'hr' AND (
      public.app_role() IN ('admin', 'ops_manager')
      OR new_handler_id = auth.uid()
      OR previous_handler_id = auth.uid()
      OR public.can_access_lead(lead_id)
    )
  );

-- ----------------------------------------------------------------------------
-- Policies: Uploads, Staging, Meetings, Activities
-- ----------------------------------------------------------------------------

CREATE POLICY lead_uploads_select ON public.lead_uploads FOR SELECT
  USING (
    public.app_is_active() AND public.app_role() <> 'hr' AND (
      public.app_role() IN ('admin', 'ops_manager')
      OR uploader_id = auth.uid()
      OR (public.app_role() = 'manager' AND public.is_my_report(uploader_id))
    )
  );

CREATE POLICY lead_uploads_insert ON public.lead_uploads FOR INSERT
  WITH CHECK (
    public.app_is_active()
    AND public.app_role() IN ('admin', 'ops_manager', 'manager', 'sdr', 'sales')
    AND uploader_id = auth.uid()
  );

CREATE POLICY activity_uploads_select ON public.activity_uploads FOR SELECT
  USING (
    public.app_is_active() AND public.app_role() <> 'hr' AND (
      public.app_role() IN ('admin', 'ops_manager')
      OR uploader_id = auth.uid()
      OR (public.app_role() = 'manager' AND public.is_my_report(uploader_id))
    )
  );

CREATE POLICY activity_uploads_insert ON public.activity_uploads FOR INSERT
  WITH CHECK (
    public.app_is_active()
    AND public.app_role() IN ('admin', 'ops_manager', 'manager', 'sales', 'sdr')
    AND uploader_id = auth.uid()
  );

CREATE POLICY staging_rows_select ON public.import_staging_rows FOR SELECT
  USING (
    public.app_is_active() AND (
      public.app_role() IN ('admin', 'ops_manager')
      OR (upload_kind = 'lead' AND EXISTS (SELECT 1 FROM public.lead_uploads lu WHERE lu.id = upload_id AND lu.uploader_id = auth.uid()))
      OR (upload_kind = 'activity' AND EXISTS (SELECT 1 FROM public.activity_uploads au WHERE au.id = upload_id AND au.uploader_id = auth.uid()))
    )
  );

CREATE POLICY meetings_select ON public.meetings FOR SELECT
  USING (
    public.app_is_active() AND public.app_role() <> 'hr' AND (
      public.app_role() IN ('admin', 'ops_manager')
      OR organizer_id = auth.uid()
      OR auth.uid() = ANY(attendee_ids)
      OR public.can_access_lead(lead_id)
    )
  );

CREATE POLICY meetings_write ON public.meetings FOR ALL
  USING (
    public.app_is_active() AND public.app_role() <> 'hr' AND (
      public.app_role() IN ('admin', 'ops_manager')
      OR organizer_id = auth.uid()
      OR public.can_access_lead(lead_id)
    )
  )
  WITH CHECK (
    public.app_is_active() AND public.app_role() <> 'hr'
  );

CREATE POLICY activities_select ON public.activities FOR SELECT
  USING (
    public.app_is_active() AND public.app_role() <> 'hr' AND (
      public.app_role() IN ('admin', 'ops_manager')
      OR performer_id = auth.uid()
      OR (public.app_role() = 'manager' AND public.is_my_report(performer_id))
      OR public.can_access_lead(lead_id)
    )
  );

CREATE POLICY activities_insert ON public.activities FOR INSERT
  WITH CHECK (
    public.app_is_active()
    AND public.app_role() <> 'hr'
    AND (public.app_role() IN ('admin', 'ops_manager') OR performer_id = auth.uid())
  );

-- ----------------------------------------------------------------------------
-- Policies: Deals, Proposals, Services, Terms (No HR access; SDR restricted)
-- ----------------------------------------------------------------------------

CREATE POLICY deals_select ON public.deals FOR SELECT
  USING (
    public.app_is_active()
    AND public.app_role() NOT IN ('hr', 'sdr')
    AND (
      public.app_role() IN ('admin', 'ops_manager')
      OR owner_id = auth.uid()
      OR (public.app_role() = 'manager' AND public.can_manage_team(team_id))
      OR public.can_access_client(client_id)
    )
  );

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
  );

CREATE POLICY proposals_select ON public.proposals FOR SELECT
  USING (
    public.app_is_active()
    AND public.app_role() NOT IN ('hr', 'sdr')
    AND public.can_access_client(client_id)
  );

CREATE POLICY proposals_write ON public.proposals FOR ALL
  USING (
    public.app_is_active()
    AND public.app_role() IN ('admin', 'ops_manager', 'bdm', 'sales', 'manager')
    AND public.can_access_client(client_id)
  )
  WITH CHECK (
    public.app_is_active()
    AND public.app_role() IN ('admin', 'ops_manager', 'bdm', 'sales', 'manager')
  );

CREATE POLICY services_select ON public.services FOR SELECT
  USING (public.app_is_active());

CREATE POLICY services_admin ON public.services FOR ALL
  USING (public.app_is_active() AND public.app_role() = 'admin')
  WITH CHECK (public.app_is_active() AND public.app_role() = 'admin');

CREATE POLICY client_services_select ON public.client_services FOR SELECT
  USING (public.app_role() NOT IN ('hr', 'sdr') AND public.can_access_client(client_id));

CREATE POLICY client_services_write ON public.client_services FOR ALL
  USING (
    public.app_is_active()
    AND public.app_role() IN ('admin', 'ops_manager', 'bdm', 'sales', 'manager')
    AND public.can_access_client(client_id)
  )
  WITH CHECK (
    public.app_is_active()
    AND public.app_role() IN ('admin', 'ops_manager', 'bdm', 'sales', 'manager')
  );

CREATE POLICY terms_templates_select ON public.terms_templates FOR SELECT
  USING (public.app_is_active() AND public.app_role() <> 'hr');

CREATE POLICY terms_templates_admin ON public.terms_templates FOR ALL
  USING (public.app_is_active() AND public.app_role() = 'admin')
  WITH CHECK (public.app_is_active() AND public.app_role() = 'admin');

CREATE POLICY client_terms_select ON public.client_terms FOR SELECT
  USING (public.app_role() NOT IN ('hr', 'sdr') AND public.can_access_client(client_id));

CREATE POLICY client_terms_write ON public.client_terms FOR ALL
  USING (
    public.app_is_active()
    AND public.app_role() IN ('admin', 'ops_manager', 'bdm', 'sales', 'manager')
    AND public.can_access_client(client_id)
  )
  WITH CHECK (
    public.app_is_active()
    AND public.app_role() IN ('admin', 'ops_manager', 'bdm', 'sales', 'manager')
  );

-- ----------------------------------------------------------------------------
-- Policies: Performance, Daily Updates & KPIs
-- ----------------------------------------------------------------------------

CREATE POLICY working_calendars_select ON public.working_calendars FOR SELECT
  USING (public.app_is_active());

CREATE POLICY working_calendars_admin ON public.working_calendars FOR ALL
  USING (public.app_is_active() AND public.app_role() IN ('admin', 'hr'))
  WITH CHECK (public.app_is_active() AND public.app_role() IN ('admin', 'hr'));

CREATE POLICY daily_updates_select ON public.daily_updates FOR SELECT
  USING (
    public.app_is_active() AND (
      public.app_role() IN ('admin', 'ops_manager', 'hr')
      OR user_id = auth.uid()
      OR (public.app_role() = 'manager' AND public.is_my_report(user_id))
    )
  );

CREATE POLICY daily_updates_insert ON public.daily_updates FOR INSERT
  WITH CHECK (public.app_is_active() AND user_id = auth.uid());

CREATE POLICY daily_updates_update ON public.daily_updates FOR UPDATE
  USING (
    public.app_is_active() AND (
      public.app_role() IN ('admin', 'ops_manager')
      OR user_id = auth.uid()
      OR (public.app_role() = 'manager' AND public.is_my_report(user_id))
    )
  );

CREATE POLICY daily_update_revisions_select ON public.daily_update_revisions FOR SELECT
  USING (
    public.app_is_active() AND EXISTS (
      SELECT 1 FROM public.daily_updates du
      WHERE du.id = daily_update_id
        AND (du.user_id = auth.uid() OR public.app_role() IN ('admin', 'ops_manager', 'hr') OR public.is_my_report(du.user_id))
    )
  );

CREATE POLICY kpi_definitions_select ON public.kpi_definitions FOR SELECT
  USING (public.app_is_active());

CREATE POLICY kpi_definitions_admin ON public.kpi_definitions FOR ALL
  USING (public.app_is_active() AND public.app_role() = 'admin')
  WITH CHECK (public.app_is_active() AND public.app_role() = 'admin');

CREATE POLICY targets_select ON public.targets FOR SELECT
  USING (public.app_is_active());

CREATE POLICY targets_admin ON public.targets FOR ALL
  USING (public.app_is_active() AND public.app_role() = 'admin')
  WITH CHECK (public.app_is_active() AND public.app_role() = 'admin');

CREATE POLICY kpi_snapshots_select ON public.kpi_snapshots FOR SELECT
  USING (
    public.app_is_active() AND (
      public.app_role() IN ('admin', 'ops_manager', 'hr')
      OR user_id = auth.uid()
      OR (public.app_role() = 'manager' AND public.is_my_report(user_id))
    )
  );

-- ----------------------------------------------------------------------------
-- Policies: HR & Strictly Isolated Employee Private Data
-- ----------------------------------------------------------------------------

CREATE POLICY job_openings_select ON public.job_openings FOR SELECT
  USING (
    public.app_is_active() AND (
      public.app_role() IN ('admin', 'hr', 'ops_manager')
      OR (public.app_role() = 'manager' AND (hiring_manager_id = auth.uid() OR public.can_manage_team(team_id)))
    )
  );

CREATE POLICY job_openings_write ON public.job_openings FOR ALL
  USING (public.app_is_active() AND public.app_role() IN ('admin', 'hr'))
  WITH CHECK (public.app_is_active() AND public.app_role() IN ('admin', 'hr'));

CREATE POLICY candidates_select ON public.candidates FOR SELECT
  USING (
    public.app_is_active() AND (
      public.app_role() IN ('admin', 'hr', 'ops_manager')
      OR (
        public.app_role() = 'manager'
        AND EXISTS (
          SELECT 1 FROM public.job_openings jo
          WHERE jo.id = job_opening_id
            AND (jo.hiring_manager_id = auth.uid() OR public.can_manage_team(jo.team_id))
        )
      )
    )
  );

CREATE POLICY candidates_write ON public.candidates FOR ALL
  USING (public.app_is_active() AND public.app_role() IN ('admin', 'hr'))
  WITH CHECK (public.app_is_active() AND public.app_role() IN ('admin', 'hr'));

CREATE POLICY interviews_select ON public.interviews FOR SELECT
  USING (
    public.app_is_active() AND (
      public.app_role() IN ('admin', 'hr', 'ops_manager')
      OR interviewer_id = auth.uid()
    )
  );

CREATE POLICY interviews_write ON public.interviews FOR ALL
  USING (
    public.app_is_active() AND (
      public.app_role() IN ('admin', 'hr')
      OR interviewer_id = auth.uid()
    )
  )
  WITH CHECK (
    public.app_is_active() AND (
      public.app_role() IN ('admin', 'hr')
      OR interviewer_id = auth.uid()
    )
  );

CREATE POLICY employee_documents_select ON public.employee_documents FOR SELECT
  USING (public.can_access_employee_document(id));

CREATE POLICY employee_documents_write ON public.employee_documents FOR ALL
  USING (
    public.app_is_active() AND (
      public.app_role() IN ('admin', 'hr')
      OR employee_id = auth.uid()
    )
  )
  WITH CHECK (
    public.app_is_active() AND (
      public.app_role() IN ('admin', 'hr')
      OR employee_id = auth.uid()
    )
  );

-- STRICT ISOLATION: employee_private accessible ONLY by HR & Admin
CREATE POLICY employee_private_select ON public.employee_private FOR SELECT
  USING (public.app_is_active() AND public.app_role() IN ('admin', 'hr'));

CREATE POLICY employee_private_write ON public.employee_private FOR ALL
  USING (public.app_is_active() AND public.app_role() IN ('admin', 'hr'))
  WITH CHECK (public.app_is_active() AND public.app_role() IN ('admin', 'hr'));

CREATE POLICY joining_checklists_select ON public.joining_checklists FOR SELECT
  USING (
    public.app_is_active() AND (
      public.app_role() IN ('admin', 'hr')
      OR employee_id = auth.uid()
    )
  );

CREATE POLICY joining_checklists_write ON public.joining_checklists FOR ALL
  USING (public.app_is_active() AND public.app_role() IN ('admin', 'hr'))
  WITH CHECK (public.app_is_active() AND public.app_role() IN ('admin', 'hr'));

-- ----------------------------------------------------------------------------
-- Policies: System Tables
-- ----------------------------------------------------------------------------

CREATE POLICY files_select ON public.files FOR SELECT
  USING (
    public.app_is_active() AND (
      public.app_role() = 'admin'
      OR (bucket_scope = 'hr_confidential' AND public.app_role() = 'hr')
      OR (bucket_scope = 'private' AND (owner_id = auth.uid() OR public.app_role() = 'ops_manager'))
      OR owner_id = auth.uid()
    )
  );

CREATE POLICY files_insert ON public.files FOR INSERT
  WITH CHECK (public.app_is_active() AND owner_id = auth.uid());

CREATE POLICY notifications_select ON public.notifications FOR SELECT
  USING (public.app_is_active() AND recipient_id = auth.uid());

CREATE POLICY notifications_update ON public.notifications FOR UPDATE
  USING (public.app_is_active() AND recipient_id = auth.uid())
  WITH CHECK (public.app_is_active() AND recipient_id = auth.uid());

CREATE POLICY outbox_admin ON public.notification_outbox FOR SELECT
  USING (public.app_is_active() AND public.app_role() = 'admin');

CREATE POLICY audit_log_select ON public.audit_log FOR SELECT
  USING (
    public.app_is_active() AND (
      public.app_role() = 'admin'
      OR (public.app_role() = 'ops_manager' AND entity_type NOT IN ('employee_private', 'employee_document'))
      OR (public.app_role() = 'hr' AND entity_type IN ('profile', 'employee_document', 'employee_private', 'candidate', 'job_opening', 'interview'))
    )
  );

CREATE POLICY audit_log_insert ON public.audit_log FOR INSERT
  WITH CHECK (public.app_is_active());

CREATE POLICY app_settings_select ON public.application_settings FOR SELECT
  USING (public.app_is_active() AND (is_sensitive = false OR public.app_role() = 'admin'));

CREATE POLICY app_settings_admin ON public.application_settings FOR ALL
  USING (public.app_is_active() AND public.app_role() = 'admin')
  WITH CHECK (public.app_is_active() AND public.app_role() = 'admin');

CREATE POLICY job_history_admin ON public.job_execution_history FOR SELECT
  USING (public.app_is_active() AND public.app_role() IN ('admin', 'ops_manager'));
