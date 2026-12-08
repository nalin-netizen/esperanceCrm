-- ============================================================================
-- Esperance Operating System (EOS V1.1)
-- Migration 0009: RLS evaluation performance + indexes for hot list queries
-- ============================================================================
--
-- WHY
-- The SELECT policies in 0005 call STABLE helper functions (app_role(),
-- app_is_active(), app_team_id(), auth.uid()) directly. Postgres evaluates those
-- per ROW, and each helper runs its own lookup on public.profiles. leads_select
-- and clients_select were worse: they called can_access_lead(id) /
-- can_access_client(id), which re-query the very row being checked plus ~4
-- helper calls — several extra lookups per row for every list, count and
-- dashboard query.
--
-- WHAT
-- * Parameterless helpers are wrapped as scalar sub-selects `(SELECT fn())`, which
--   Postgres plans as an InitPlan evaluated ONCE per statement (Supabase's
--   documented RLS performance pattern).
-- * leads_select / clients_select inline the exact predicate of can_access_lead /
--   can_access_client against the row's own columns (no self re-query).
-- * Access semantics are unchanged: every predicate below is logically identical
--   to the policy it replaces. Only SELECT policies are rewritten; INSERT/UPDATE
--   policies are untouched.
--
-- Non-destructive: policies are dropped and recreated inside this migration's
-- transaction; no data is modified.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Profiles
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS profiles_select ON public.profiles;
CREATE POLICY profiles_select ON public.profiles FOR SELECT
  USING (
    (SELECT public.app_is_active()) AND (
      (SELECT public.app_role()) IN ('admin', 'hr', 'ops_manager')
      OR id = (SELECT auth.uid())
      OR team_id = (SELECT public.app_team_id())
      OR public.is_my_report(id)
    )
  );

-- ---------------------------------------------------------------------------
-- Leads & Clients (inline of can_access_lead / can_access_client)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS leads_select ON public.leads;
CREATE POLICY leads_select ON public.leads FOR SELECT
  USING (
    (SELECT public.app_is_active())
    AND (SELECT public.app_role()) <> 'hr'
    AND (
      (SELECT public.app_role()) IN ('admin', 'ops_manager')
      OR current_handler_id = (SELECT auth.uid())
      OR ((SELECT public.app_role()) = 'manager' AND public.can_manage_team(team_id))
    )
  );

DROP POLICY IF EXISTS clients_select ON public.clients;
CREATE POLICY clients_select ON public.clients FOR SELECT
  USING (
    (SELECT public.app_is_active())
    AND (SELECT public.app_role()) <> 'hr'
    AND (
      (SELECT public.app_role()) IN ('admin', 'ops_manager')
      OR current_handler_id = (SELECT auth.uid())
      OR ((SELECT public.app_role()) = 'manager' AND public.can_manage_team(team_id))
    )
  );

-- ---------------------------------------------------------------------------
-- Transfers & Assignments
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS transfers_select ON public.client_transfers;
CREATE POLICY transfers_select ON public.client_transfers FOR SELECT
  USING (
    (SELECT public.app_is_active()) AND (SELECT public.app_role()) <> 'hr' AND (
      (SELECT public.app_role()) IN ('admin', 'ops_manager')
      OR from_handler_id = (SELECT auth.uid())
      OR to_handler_id = (SELECT auth.uid())
      OR initiated_by = (SELECT auth.uid())
      OR public.can_approve_transfer(id)
      OR ((SELECT public.app_role()) = 'manager' AND public.can_manage_team(to_team_id))
    )
  );

DROP POLICY IF EXISTS assignments_select ON public.lead_assignments;
CREATE POLICY assignments_select ON public.lead_assignments FOR SELECT
  USING (
    (SELECT public.app_is_active()) AND (SELECT public.app_role()) <> 'hr' AND (
      (SELECT public.app_role()) IN ('admin', 'ops_manager')
      OR new_handler_id = (SELECT auth.uid())
      OR previous_handler_id = (SELECT auth.uid())
      OR public.can_access_lead(lead_id)
    )
  );

-- ---------------------------------------------------------------------------
-- Uploads, Meetings, Activities
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS lead_uploads_select ON public.lead_uploads;
CREATE POLICY lead_uploads_select ON public.lead_uploads FOR SELECT
  USING (
    (SELECT public.app_is_active()) AND (SELECT public.app_role()) <> 'hr' AND (
      (SELECT public.app_role()) IN ('admin', 'ops_manager')
      OR uploader_id = (SELECT auth.uid())
      OR ((SELECT public.app_role()) = 'manager' AND public.is_my_report(uploader_id))
    )
  );

DROP POLICY IF EXISTS activity_uploads_select ON public.activity_uploads;
CREATE POLICY activity_uploads_select ON public.activity_uploads FOR SELECT
  USING (
    (SELECT public.app_is_active()) AND (SELECT public.app_role()) <> 'hr' AND (
      (SELECT public.app_role()) IN ('admin', 'ops_manager')
      OR uploader_id = (SELECT auth.uid())
      OR ((SELECT public.app_role()) = 'manager' AND public.is_my_report(uploader_id))
    )
  );

DROP POLICY IF EXISTS meetings_select ON public.meetings;
CREATE POLICY meetings_select ON public.meetings FOR SELECT
  USING (
    (SELECT public.app_is_active()) AND (SELECT public.app_role()) <> 'hr' AND (
      (SELECT public.app_role()) IN ('admin', 'ops_manager')
      OR organizer_id = (SELECT auth.uid())
      OR (SELECT auth.uid()) = ANY(attendee_ids)
      OR public.can_access_lead(lead_id)
    )
  );

DROP POLICY IF EXISTS activities_select ON public.activities;
CREATE POLICY activities_select ON public.activities FOR SELECT
  USING (
    (SELECT public.app_is_active()) AND (SELECT public.app_role()) <> 'hr' AND (
      (SELECT public.app_role()) IN ('admin', 'ops_manager')
      OR performer_id = (SELECT auth.uid())
      OR ((SELECT public.app_role()) = 'manager' AND public.is_my_report(performer_id))
      OR public.can_access_lead(lead_id)
    )
  );

-- ---------------------------------------------------------------------------
-- Deals & Proposals
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS deals_select ON public.deals;
CREATE POLICY deals_select ON public.deals FOR SELECT
  USING (
    (SELECT public.app_is_active())
    AND (SELECT public.app_role()) NOT IN ('hr', 'sdr')
    AND (
      (SELECT public.app_role()) IN ('admin', 'ops_manager')
      OR owner_id = (SELECT auth.uid())
      OR ((SELECT public.app_role()) = 'manager' AND public.can_manage_team(team_id))
      OR public.can_access_client(client_id)
    )
  );

DROP POLICY IF EXISTS proposals_select ON public.proposals;
CREATE POLICY proposals_select ON public.proposals FOR SELECT
  USING (
    (SELECT public.app_is_active())
    AND (SELECT public.app_role()) NOT IN ('hr', 'sdr')
    AND public.can_access_client(client_id)
  );

-- ---------------------------------------------------------------------------
-- Daily updates, notifications, audit log
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS daily_updates_select ON public.daily_updates;
CREATE POLICY daily_updates_select ON public.daily_updates FOR SELECT
  USING (
    (SELECT public.app_is_active()) AND (
      (SELECT public.app_role()) IN ('admin', 'ops_manager', 'hr')
      OR user_id = (SELECT auth.uid())
      OR ((SELECT public.app_role()) = 'manager' AND public.is_my_report(user_id))
    )
  );

DROP POLICY IF EXISTS notifications_select ON public.notifications;
CREATE POLICY notifications_select ON public.notifications FOR SELECT
  USING ((SELECT public.app_is_active()) AND recipient_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS audit_log_select ON public.audit_log;
CREATE POLICY audit_log_select ON public.audit_log FOR SELECT
  USING (
    (SELECT public.app_is_active()) AND (
      (SELECT public.app_role()) = 'admin'
      OR ((SELECT public.app_role()) = 'ops_manager' AND entity_type NOT IN ('employee_private', 'employee_document'))
      OR ((SELECT public.app_role()) = 'hr' AND entity_type IN ('profile', 'employee_document', 'employee_private', 'candidate', 'job_opening', 'interview'))
    )
  );

-- ---------------------------------------------------------------------------
-- Indexes matching existing query patterns (ORDER BY + LIMIT/RANGE lists,
-- per-owner filters used by KPI counts and RLS predicates).
-- Plain CREATE INDEX because Supabase migrations run in a transaction; apply
-- during a low-traffic window on large tables.
-- ---------------------------------------------------------------------------
-- LeadService.listLeads: ORDER BY created_at DESC with range, optionally scoped.
CREATE INDEX IF NOT EXISTS idx_leads_created_at ON public.leads(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_handler_created ON public.leads(current_handler_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_team_created ON public.leads(team_id, created_at DESC);
-- ClientService.listClients: ORDER BY created_at DESC.
CREATE INDEX IF NOT EXISTS idx_clients_created_at ON public.clients(created_at DESC);
-- Dashboard handover queue: onboarding_status filter ordered by updated_at.
CREATE INDEX IF NOT EXISTS idx_clients_onboarding_updated ON public.clients(onboarding_status, updated_at DESC);
-- ActivityService.listActivities ORDER BY work_at DESC; KPI counts by type/outcome.
CREATE INDEX IF NOT EXISTS idx_activities_work_at ON public.activities(work_at DESC);
CREATE INDEX IF NOT EXISTS idx_activities_type_outcome ON public.activities(activity_type, call_outcome);
-- Dashboards: scheduled meetings ordered by time.
CREATE INDEX IF NOT EXISTS idx_meetings_status_scheduled ON public.meetings(status, scheduled_at);
-- Transfers own-scope OR filter / RLS (initiated_by had no index).
CREATE INDEX IF NOT EXISTS idx_transfers_initiated_by ON public.client_transfers(initiated_by, requested_at DESC);
-- DealService.listDeals ORDER BY updated_at DESC; manager RLS by team.
CREATE INDEX IF NOT EXISTS idx_deals_updated_at ON public.deals(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_deals_team_id ON public.deals(team_id);
-- KPI proposal counts per uploader.
CREATE INDEX IF NOT EXISTS idx_proposals_uploaded_by ON public.proposals(uploaded_by);
-- HR dashboard upcoming interviews.
CREATE INDEX IF NOT EXISTS idx_interviews_status_scheduled ON public.interviews(status, scheduled_at);
