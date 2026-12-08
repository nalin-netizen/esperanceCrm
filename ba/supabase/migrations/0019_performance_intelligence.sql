-- =============================================================================
-- EOS Migration 0019: Employee Performance Intelligence
--   * Extends the EXISTING kpi_definitions / targets / kpi_snapshots model
--     (no second KPI system is introduced).
--   * Target versioning with reasons, KPI weights/direction/sample rules.
--   * Overall performance snapshots, improvement plans/actions, structured
--     feedback, work blockers.
--   * Tightens targets RLS (individual targets are performance-confidential).
--   * In-app notification de-duplication key.
--   * Indexes for period-bounded performance source queries.
-- Idempotent: safe to re-run.
-- =============================================================================

-- 1. KPI definitions: configuration columns -----------------------------------
ALTER TABLE public.kpi_definitions
  ALTER COLUMN default_target DROP NOT NULL,
  ALTER COLUMN red_threshold SET DEFAULT 0,
  ALTER COLUMN green_threshold SET DEFAULT 0,
  ADD COLUMN IF NOT EXISTS applicable_roles public.app_role[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS direction TEXT NOT NULL DEFAULT 'higher_is_better'
    CHECK (direction IN ('higher_is_better', 'lower_is_better')),
  ADD COLUMN IF NOT EXISTS weight NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (weight >= 0 AND weight <= 100),
  ADD COLUMN IF NOT EXISTS min_sample INTEGER CHECK (min_sample IS NULL OR min_sample >= 0),
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'activity'
    CHECK (category IN ('activity', 'quality', 'outcome', 'compliance', 'timeliness'));

UPDATE public.kpi_definitions
SET applicable_roles = ARRAY[applicable_role]
WHERE applicable_roles = '{}';

-- Default weights for the seeded V1.1 KPIs (configurable by Admin).
UPDATE public.kpi_definitions SET weight = 30, category = 'quality', name = 'Qualified Leads' WHERE code = 'sdr_monthly_hot_leads' AND weight = 0;
UPDATE public.kpi_definitions SET weight = 20, category = 'outcome' WHERE code = 'sdr_monthly_meetings' AND weight = 0;
UPDATE public.kpi_definitions SET weight = 20 WHERE code = 'bdm_monthly_meetings' AND weight = 0;
UPDATE public.kpi_definitions SET weight = 20 WHERE code = 'bdm_monthly_proposals' AND weight = 0;
UPDATE public.kpi_definitions SET weight = 25, category = 'outcome' WHERE code IN ('bdm_monthly_deals_won', 'bdm_monthly_won_value') AND weight = 0;
UPDATE public.kpi_definitions SET weight = 25 WHERE code = 'sales_daily_calls' AND weight = 0;
UPDATE public.kpi_definitions SET weight = 35, category = 'outcome' WHERE code = 'sales_monthly_deals_won' AND weight = 0;

-- New KPI definitions. default_target is NULL wherever management has not
-- approved a number: those KPIs show "Not Configured" (never "poor").
INSERT INTO public.kpi_definitions
  (code, name, description, applicable_role, applicable_roles, period, unit, default_target, red_threshold, green_threshold,
   is_configurable_pending_approval, direction, weight, min_sample, category)
VALUES
  ('sdr_monthly_leads_generated', 'Leads Generated', 'New non-archived leads where the employee is the original generator', 'sdr', ARRAY['sdr']::public.app_role[], 'monthly', 'count', NULL, 0, 0, true, 'higher_is_better', 20, NULL, 'activity'),
  ('sdr_monthly_follow_ups', 'Follow-ups Completed', 'Logged follow-up activities', 'sdr', ARRAY['sdr']::public.app_role[], 'monthly', 'count', NULL, 0, 0, true, 'higher_is_better', 20, NULL, 'activity'),
  ('sdr_lead_qualification_rate', 'Lead Qualification Rate', 'Qualified leads / leads generated (%)', 'sdr', ARRAY['sdr']::public.app_role[], 'monthly', 'percent', NULL, 0, 0, true, 'higher_is_better', 0, 10, 'quality'),
  ('sdr_prospect_registrations', 'Prospect Registrations', 'Client records registered by the original generator', 'sdr', ARRAY['sdr']::public.app_role[], 'monthly', 'count', NULL, 0, 0, true, 'higher_is_better', 0, NULL, 'outcome'),
  ('bdm_conversion_rate', 'Deal Conversion Rate', 'Won / (won + lost) deals closed in period (%)', 'bdm', ARRAY['bdm', 'sales']::public.app_role[], 'monthly', 'percent', NULL, 0, 0, true, 'higher_is_better', 0, 3, 'quality'),
  ('sales_monthly_meetings_completed', 'Meetings Completed', 'Meetings organized and completed', 'sales', ARRAY['sales']::public.app_role[], 'monthly', 'count', NULL, 0, 0, true, 'higher_is_better', 20, NULL, 'activity'),
  ('sales_monthly_follow_ups', 'Client Follow-ups', 'Logged follow-up activities', 'sales', ARRAY['sales']::public.app_role[], 'monthly', 'count', NULL, 0, 0, true, 'higher_is_better', 10, NULL, 'activity'),
  ('ops_handovers_completed', 'Client Handovers Accepted', 'Delivery handovers acknowledged', 'ops_manager', ARRAY['ops_manager']::public.app_role[], 'monthly', 'count', NULL, 0, 0, true, 'higher_is_better', 25, NULL, 'outcome'),
  ('ops_transfer_approvals', 'Transfer Approvals Processed', 'Client transfers approved', 'ops_manager', ARRAY['ops_manager']::public.app_role[], 'monthly', 'count', NULL, 0, 0, true, 'higher_is_better', 10, NULL, 'activity'),
  ('mgr_team_reporting_compliance', 'Team Reporting Compliance', 'Share of direct reports'' expected daily reports submitted (%)', 'manager', ARRAY['manager']::public.app_role[], 'monthly', 'percent', 100, 0, 0, true, 'higher_is_better', 30, 5, 'compliance'),
  ('mgr_approval_turnaround_hours', 'Transfer Approval Turnaround', 'Average hours from request to approval', 'manager', ARRAY['manager']::public.app_role[], 'monthly', 'hours', NULL, 0, 0, true, 'lower_is_better', 25, 3, 'timeliness'),
  ('mgr_overdue_approvals', 'Overdue Approvals', 'Team transfers pending approval for more than 24 hours', 'manager', ARRAY['manager', 'ops_manager']::public.app_role[], 'monthly', 'count', NULL, 0, 0, true, 'lower_is_better', 20, NULL, 'timeliness'),
  ('hr_interviews_completed', 'Interviews Completed', 'Interviews completed', 'hr', ARRAY['hr']::public.app_role[], 'monthly', 'count', NULL, 0, 0, true, 'higher_is_better', 25, NULL, 'activity'),
  ('hr_documents_verified', 'Documents Verified', 'Employee documents verified', 'hr', ARRAY['hr']::public.app_role[], 'monthly', 'count', NULL, 0, 0, true, 'higher_is_better', 25, NULL, 'activity'),
  ('hr_positions_filled', 'Positions Filled', 'Candidates reaching Joined', 'hr', ARRAY['hr']::public.app_role[], 'monthly', 'count', NULL, 0, 0, true, 'higher_is_better', 10, NULL, 'outcome'),
  ('hr_leave_turnaround_hours', 'Leave Processing Turnaround', 'Average hours from leave request to review', 'hr', ARRAY['hr']::public.app_role[], 'monthly', 'hours', NULL, 0, 0, true, 'lower_is_better', 20, 3, 'timeliness'),
  ('hr_correction_turnaround_hours', 'Attendance Correction Turnaround', 'Average hours from correction request to review', 'hr', ARRAY['hr']::public.app_role[], 'monthly', 'hours', NULL, 0, 0, true, 'lower_is_better', 10, 3, 'timeliness'),
  ('tasks_on_time_rate', 'On-time Task Completion', 'Due tasks completed on or before due date (%)', 'manager', ARRAY['manager', 'ops_manager']::public.app_role[], 'monthly', 'percent', NULL, 0, 0, true, 'higher_is_better', 15, 5, 'timeliness'),
  ('overdue_tasks', 'Overdue Tasks', 'Open Board tasks past due date', 'ops_manager', ARRAY['ops_manager']::public.app_role[], 'monthly', 'count', NULL, 0, 0, true, 'lower_is_better', 20, NULL, 'timeliness'),
  ('daily_report_compliance', 'Daily Report Compliance', 'Completed eligible working days with a submitted daily report (%)', 'sdr', ARRAY['ops_manager', 'manager', 'hr', 'sdr', 'bdm', 'sales']::public.app_role[], 'monthly', 'percent', 100, 0, 0, false, 'higher_is_better', 10, 1, 'compliance')
ON CONFLICT (code) DO NOTHING;

-- 2. Targets: versioning, reasons and approval trail ---------------------------
ALTER TABLE public.targets
  ALTER COLUMN red_threshold SET DEFAULT 0,
  ALTER COLUMN green_threshold SET DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reason TEXT,
  ADD COLUMN IF NOT EXISTS superseded_by UUID REFERENCES public.targets(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES public.profiles(id);

DO $$ BEGIN
  ALTER TABLE public.targets ADD CONSTRAINT chk_targets_effective_range CHECK (effective_to IS NULL OR effective_to >= effective_from);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_targets_user_kpi_from ON public.targets(user_id, kpi_code, effective_from DESC) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_targets_role_kpi_from ON public.targets(applicable_role, kpi_code, effective_from DESC) WHERE user_id IS NULL;

-- Individual targets are performance-confidential: visible to the employee,
-- their management chain and Admin/Ops/HR. Role-wide targets stay visible to all.
DROP POLICY IF EXISTS targets_select ON public.targets;
CREATE POLICY targets_select ON public.targets FOR SELECT
  USING (
    public.app_is_active() AND (
      user_id IS NULL
      OR user_id = auth.uid()
      OR public.app_role() IN ('admin', 'ops_manager', 'hr')
      OR (public.app_role() = 'manager' AND public.is_my_report(user_id))
    )
  );

-- Managers may add employee-specific target versions for their reports only.
DROP POLICY IF EXISTS targets_manager_insert ON public.targets;
CREATE POLICY targets_manager_insert ON public.targets FOR INSERT
  WITH CHECK (
    public.app_is_active() AND public.app_role() = 'manager'
    AND user_id IS NOT NULL AND public.is_my_report(user_id)
  );
DROP POLICY IF EXISTS targets_manager_update ON public.targets;
CREATE POLICY targets_manager_update ON public.targets FOR UPDATE
  USING (public.app_is_active() AND public.app_role() = 'manager' AND user_id IS NOT NULL AND public.is_my_report(user_id))
  WITH CHECK (public.app_is_active() AND public.app_role() = 'manager' AND user_id IS NOT NULL AND public.is_my_report(user_id));

-- 3. KPI snapshots: fractional values + classification ------------------------
-- rag_status becomes nullable: "gray" (not configured / insufficient data) must
-- never be stored as red or yellow.
ALTER TABLE public.kpi_snapshots
  ALTER COLUMN rag_status DROP NOT NULL,
  ALTER COLUMN rag_status DROP DEFAULT,
  ALTER COLUMN actual_value TYPE NUMERIC(18, 2),
  ALTER COLUMN target_value TYPE NUMERIC(18, 2),
  ADD COLUMN IF NOT EXISTS period_end DATE,
  ADD COLUMN IF NOT EXISTS achievement_pct NUMERIC(8, 2),
  ADD COLUMN IF NOT EXISTS pace_pct NUMERIC(8, 2),
  ADD COLUMN IF NOT EXISTS score NUMERIC(8, 2),
  ADD COLUMN IF NOT EXISTS level TEXT,
  ADD COLUMN IF NOT EXISTS evaluation_status TEXT;

CREATE TABLE IF NOT EXISTS public.performance_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  period_type TEXT NOT NULL CHECK (period_type IN ('day', 'week', 'month', 'quarter', 'custom')),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  overall_score NUMERIC(8, 2),
  level TEXT NOT NULL,
  status TEXT NOT NULL,
  completeness NUMERIC(5, 4) NOT NULL DEFAULT 0,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, period_type, period_start)
);
CREATE INDEX IF NOT EXISTS idx_perf_snapshots_period ON public.performance_snapshots(period_type, period_start DESC, level);
ALTER TABLE public.performance_snapshots ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS performance_snapshots_select ON public.performance_snapshots;
CREATE POLICY performance_snapshots_select ON public.performance_snapshots FOR SELECT
  USING (
    public.app_is_active() AND (
      user_id = auth.uid()
      OR public.app_role() IN ('admin', 'ops_manager', 'hr')
      OR (public.app_role() = 'manager' AND public.is_my_report(user_id))
    )
  );

-- 4. Improvement plans, actions, feedback, blockers ---------------------------
CREATE TABLE IF NOT EXISTS public.improvement_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  manager_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  kpi_code TEXT REFERENCES public.kpi_definitions(code),
  improvement_area TEXT NOT NULL CHECK (char_length(btrim(improvement_area)) BETWEEN 3 AND 200),
  current_performance TEXT CHECK (current_performance IS NULL OR char_length(current_performance) <= 500),
  expected_performance TEXT NOT NULL CHECK (char_length(btrim(expected_performance)) BETWEEN 3 AND 500),
  start_date DATE NOT NULL,
  review_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'not_started'
    CHECK (status IN ('not_started', 'in_progress', 'under_review', 'completed', 'needs_revision')),
  progress SMALLINT NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  employee_feedback TEXT CHECK (employee_feedback IS NULL OR char_length(employee_feedback) <= 2000),
  manager_feedback TEXT CHECK (manager_feedback IS NULL OR char_length(manager_feedback) <= 2000),
  completed_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_improvement_plan_dates CHECK (review_date >= start_date)
);
CREATE INDEX IF NOT EXISTS idx_improvement_plans_employee ON public.improvement_plans(employee_id, status, review_date);
CREATE INDEX IF NOT EXISTS idx_improvement_plans_manager ON public.improvement_plans(manager_id, status, review_date);

CREATE TABLE IF NOT EXISTS public.improvement_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id UUID NOT NULL REFERENCES public.improvement_plans(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 200),
  due_date DATE,
  -- Linked Board card (one per action; never duplicated on re-sync).
  work_item_id UUID UNIQUE REFERENCES public.work_items(id) ON DELETE SET NULL,
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_improvement_actions_plan ON public.improvement_actions(plan_id);

CREATE TABLE IF NOT EXISTS public.performance_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES public.profiles(id),
  plan_id UUID REFERENCES public.improvement_plans(id) ON DELETE SET NULL,
  period_start DATE,
  strengths TEXT CHECK (strengths IS NULL OR char_length(strengths) <= 2000),
  improvement_area TEXT CHECK (improvement_area IS NULL OR char_length(improvement_area) <= 2000),
  supporting_evidence TEXT CHECK (supporting_evidence IS NULL OR char_length(supporting_evidence) <= 2000),
  expected_outcome TEXT CHECK (expected_outcome IS NULL OR char_length(expected_outcome) <= 2000),
  agreed_action TEXT CHECK (agreed_action IS NULL OR char_length(agreed_action) <= 2000),
  review_date DATE,
  employee_response TEXT CHECK (employee_response IS NULL OR char_length(employee_response) <= 2000),
  employee_responded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_performance_feedback_employee ON public.performance_feedback(employee_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.performance_blockers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  kpi_code TEXT REFERENCES public.kpi_definitions(code),
  blocker_type TEXT NOT NULL CHECK (blocker_type IN (
    'waiting_for_client', 'pending_manager_approval', 'missing_requirements',
    'technical_issue', 'delayed_internal_handover', 'unavailable_resources', 'other'
  )),
  description TEXT NOT NULL CHECK (char_length(btrim(description)) BETWEEN 5 AND 1000),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'verified', 'resolved', 'dismissed')),
  reviewed_by UUID REFERENCES public.profiles(id),
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_performance_blockers_employee ON public.performance_blockers(employee_id, status, created_at DESC);

ALTER TABLE public.improvement_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.improvement_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.performance_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.performance_blockers ENABLE ROW LEVEL SECURITY;

-- Participants only: the employee, their management chain, Admin and Ops.
-- HR reads (approved review information) but does not author coaching records.
CREATE OR REPLACE FUNCTION public.can_view_performance_of(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.app_is_active() AND (
    p_user_id = auth.uid()
    OR public.app_role() IN ('admin', 'ops_manager', 'hr')
    OR (public.app_role() = 'manager' AND public.is_my_report(p_user_id))
  );
$$;

CREATE OR REPLACE FUNCTION public.can_coach(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.app_is_active() AND p_user_id <> auth.uid() AND (
    public.app_role() IN ('admin', 'ops_manager')
    OR (public.app_role() = 'manager' AND public.is_my_report(p_user_id))
  );
$$;

DROP POLICY IF EXISTS improvement_plans_select ON public.improvement_plans;
CREATE POLICY improvement_plans_select ON public.improvement_plans FOR SELECT USING (public.can_view_performance_of(employee_id));
DROP POLICY IF EXISTS improvement_plans_insert ON public.improvement_plans;
CREATE POLICY improvement_plans_insert ON public.improvement_plans FOR INSERT
  WITH CHECK (created_by = auth.uid() AND (public.can_coach(employee_id) OR employee_id = auth.uid()));
DROP POLICY IF EXISTS improvement_plans_update ON public.improvement_plans;
CREATE POLICY improvement_plans_update ON public.improvement_plans FOR UPDATE
  USING (public.can_coach(employee_id) OR employee_id = auth.uid())
  WITH CHECK (public.can_coach(employee_id) OR employee_id = auth.uid());

DROP POLICY IF EXISTS improvement_actions_select ON public.improvement_actions;
CREATE POLICY improvement_actions_select ON public.improvement_actions FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.improvement_plans p WHERE p.id = plan_id AND public.can_view_performance_of(p.employee_id)));
DROP POLICY IF EXISTS improvement_actions_write ON public.improvement_actions;
CREATE POLICY improvement_actions_write ON public.improvement_actions FOR ALL
  USING (EXISTS (SELECT 1 FROM public.improvement_plans p WHERE p.id = plan_id AND (public.can_coach(p.employee_id) OR p.employee_id = auth.uid())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.improvement_plans p WHERE p.id = plan_id AND (public.can_coach(p.employee_id) OR p.employee_id = auth.uid())));

DROP POLICY IF EXISTS performance_feedback_select ON public.performance_feedback;
CREATE POLICY performance_feedback_select ON public.performance_feedback FOR SELECT USING (public.can_view_performance_of(employee_id));
DROP POLICY IF EXISTS performance_feedback_insert ON public.performance_feedback;
CREATE POLICY performance_feedback_insert ON public.performance_feedback FOR INSERT
  WITH CHECK (author_id = auth.uid() AND public.can_coach(employee_id));
DROP POLICY IF EXISTS performance_feedback_update ON public.performance_feedback;
CREATE POLICY performance_feedback_update ON public.performance_feedback FOR UPDATE
  USING (author_id = auth.uid() OR employee_id = auth.uid())
  WITH CHECK (author_id = auth.uid() OR employee_id = auth.uid());

DROP POLICY IF EXISTS performance_blockers_select ON public.performance_blockers;
CREATE POLICY performance_blockers_select ON public.performance_blockers FOR SELECT USING (public.can_view_performance_of(employee_id));
DROP POLICY IF EXISTS performance_blockers_insert ON public.performance_blockers;
CREATE POLICY performance_blockers_insert ON public.performance_blockers FOR INSERT
  WITH CHECK (employee_id = auth.uid() AND public.app_is_active());
DROP POLICY IF EXISTS performance_blockers_update ON public.performance_blockers;
CREATE POLICY performance_blockers_update ON public.performance_blockers FOR UPDATE
  USING (employee_id = auth.uid() OR public.can_coach(employee_id))
  WITH CHECK (employee_id = auth.uid() OR public.can_coach(employee_id));

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['improvement_plans', 'improvement_actions', 'performance_feedback', 'performance_blockers'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_updated_at ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER trg_%s_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at()', t, t);
  END LOOP;
END $$;

-- 5. Notification de-duplication ----------------------------------------------
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS dedupe_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_recipient_dedupe
  ON public.notifications(recipient_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

-- 6. Indexes for period-bounded performance source queries --------------------
CREATE INDEX IF NOT EXISTS idx_leads_generator_created_active ON public.leads(original_generator_id, created_at DESC) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_clients_generator_created_active ON public.clients(original_generator_id, created_at DESC) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_deals_owner_won_at ON public.deals(owner_id, won_at DESC) WHERE won_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_deals_owner_lost_at ON public.deals(owner_id, lost_at DESC) WHERE lost_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_transfers_initiated_accepted ON public.client_transfers(initiated_by, accepted_at DESC) WHERE accepted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_transfers_approved_by ON public.client_transfers(approved_by, approved_at DESC) WHERE approved_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_proposals_uploader_sent ON public.proposals(uploaded_by, sent_at DESC) WHERE sent_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_clients_delivery_ack ON public.clients(delivery_acknowledged_by, delivery_acknowledged_at DESC) WHERE delivery_acknowledged_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_employee_docs_verified_by ON public.employee_documents(verified_by, verified_at DESC) WHERE verified_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_interviews_completed ON public.interviews(created_by, completed_at DESC) WHERE completed_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_leave_requests_reviewer ON public.leave_requests(reviewed_by, reviewed_at DESC) WHERE reviewed_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_attendance_corrections_reviewer ON public.attendance_corrections(reviewed_by, reviewed_at DESC) WHERE reviewed_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_work_items_owner_due ON public.work_items(owner_id, due_date) WHERE archived_at IS NULL AND due_date IS NOT NULL;
