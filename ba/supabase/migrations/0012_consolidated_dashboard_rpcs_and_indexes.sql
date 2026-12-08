-- =============================================================================
-- EOS Migration 0012: Consolidated Dashboard RPCs & List Query Indexes
--
-- Performance root causes addressed:
-- 1. `KPIService.getSalesWorkStats` previously fired 12 separate queries
--    (including duplicate `aggregateDealsByStage` + 4 separate scans on
--    `activities`, 2 on `leads`, 2 on `meetings`).
-- 2. HR Dashboard previously fired 13 separate queries (4 profile counts +
--    6 candidate stage counts).
-- 3. Both `rpc_sales_work_stats` and `rpc_hr_dashboard_summary` are declared
--    `SECURITY INVOKER` so PostgreSQL RLS policies still govern row visibility
--    strictly per signed-in employee role.
-- =============================================================================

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
      jsonb_build_object(
        'stage', d.stage,
        'deal_count', d.cnt,
        'total_value_paise', d.val
      )
    ),
    '[]'::jsonb
  )
  INTO v_deals
  FROM (
    SELECT
      stage::text AS stage,
      COUNT(*)::bigint AS cnt,
      COALESCE(SUM(value_paise), 0)::bigint AS val
    FROM public.deals
    WHERE (p_employee_id IS NULL OR owner_id = p_employee_id)
      AND (p_team_id IS NULL OR team_id = p_team_id)
    GROUP BY stage
  ) d;

  SELECT jsonb_build_object(
    'total', COUNT(*)::bigint,
    'hot', COUNT(*) FILTER (WHERE status = 'hot')::bigint
  )
  INTO v_leads
  FROM public.leads
  WHERE (p_employee_id IS NULL OR original_generator_id = p_employee_id);

  SELECT COUNT(*)::bigint
  INTO v_clients
  FROM public.clients
  WHERE (p_employee_id IS NULL OR original_generator_id = p_employee_id);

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
  WHERE status <> 'draft'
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
  FROM public.candidates;

  RETURN jsonb_build_object(
    'profiles', COALESCE(v_profiles, '{"total":0,"active":0,"on_notice":0,"exited":0}'::jsonb),
    'open_job_openings', COALESCE(v_open_jobs, 0),
    'candidates', COALESCE(v_candidates, '{"applied":0,"screening":0,"interview":0,"offer":0,"joined":0,"rejected":0}'::jsonb)
  );
END;
$$;

-- Additional indexes supporting Audit Logs, Daily Updates, Activities, and Employees Directory paging
CREATE INDEX IF NOT EXISTS idx_audit_log_created_at ON public.audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_profiles_full_name ON public.profiles(full_name);
CREATE INDEX IF NOT EXISTS idx_activities_performer_work_at ON public.activities(performer_id, work_at DESC);
CREATE INDEX IF NOT EXISTS idx_daily_updates_work_date ON public.daily_updates(work_date DESC);
CREATE INDEX IF NOT EXISTS idx_transfers_requested_at ON public.client_transfers(requested_at DESC);
