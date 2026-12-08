-- =============================================================================
-- EOS Migration 0016: Detail Page, Timeline & Dashboard Headcount Indexes
--
-- Performance root causes addressed:
-- 1. Lead & Client detail pages filter activities, meetings, transfers and
--    lead assignments by lead_id ordered descending by timestamp.
-- 2. Planner & My Workspace filter active leads by handler + next_follow_up_at.
-- 3. Admin/Ops dashboards & HR views run status/onboarding/document count checks.
-- 4. Employee profile account activity queries audit_log by entity_id.
--
-- Non-destructive: CREATE INDEX IF NOT EXISTS only.
-- =============================================================================

CREATE INDEX IF NOT EXISTS idx_activities_lead_work_at
  ON public.activities(lead_id, work_at DESC);

CREATE INDEX IF NOT EXISTS idx_meetings_lead_scheduled
  ON public.meetings(lead_id, scheduled_at DESC);

CREATE INDEX IF NOT EXISTS idx_lead_assignments_lead_created
  ON public.lead_assignments(lead_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_client_transfers_lead_req
  ON public.client_transfers(lead_id, requested_at DESC);

CREATE INDEX IF NOT EXISTS idx_leads_handler_followup_active
  ON public.leads(current_handler_id, next_follow_up_at)
  WHERE archived_at IS NULL AND next_follow_up_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_clients_status_onboarding
  ON public.clients(status, onboarding_status);

CREATE INDEX IF NOT EXISTS idx_employee_documents_emp_created
  ON public.employee_documents(employee_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_employee_documents_status
  ON public.employee_documents(verification_status);

CREATE INDEX IF NOT EXISTS idx_audit_log_entity_created
  ON public.audit_log(entity_id, created_at DESC);
