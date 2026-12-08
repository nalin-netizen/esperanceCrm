-- ============================================================================
-- Esperance Operating System (EOS V1.1)
-- Migration 0010: Database-side aggregates + import duplicate lookup
-- ============================================================================
--
-- WHY
-- Several reports downloaded raw rows and summed them in Node. PostgREST caps
-- every response at `max-rows` (1,000 by default on Supabase), so once a table
-- grew past 1,000 visible rows those totals (won deal value, pipeline by stage,
-- lead source report, leaderboard call counts) were silently wrong.
--
-- WHAT
-- * Aggregate functions are SECURITY INVOKER: they run as the calling employee,
--   so the existing RLS SELECT policies still decide which rows are counted.
--   Optional scope parameters mirror the service-layer scoping (own/team).
--   Each returns one row per group (stage / source / employee), far below the
--   response cap.
-- * rpc_existing_lead_fingerprints is SECURITY DEFINER on purpose: the
--   duplicate-fingerprint unique index is global, but an SDR's RLS only shows
--   their own leads, so import previews missed cross-team duplicates that then
--   failed at commit. It returns ONLY the fingerprints (opaque hashes) that
--   already exist — no lead data — and only to active employees whose role may
--   import leads.
-- Non-destructive: functions and grants only.
-- ============================================================================

-- Deals grouped by stage (pipeline summary, won value, deal conversion).
CREATE OR REPLACE FUNCTION public.rpc_deal_stage_summary(
  p_owner_id UUID DEFAULT NULL,
  p_team_id UUID DEFAULT NULL
)
RETURNS TABLE (stage TEXT, deal_count BIGINT, total_value_paise NUMERIC)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT d.stage::TEXT, count(*)::BIGINT, COALESCE(sum(d.value_paise), 0)::NUMERIC
  FROM public.deals d
  WHERE (p_owner_id IS NULL OR d.owner_id = p_owner_id)
    AND (p_team_id IS NULL OR d.team_id = p_team_id)
  GROUP BY d.stage;
$$;

-- Lead upload batch totals (Excel import statistics on KPI cards).
CREATE OR REPLACE FUNCTION public.rpc_lead_upload_totals(p_uploader_id UUID DEFAULT NULL)
RETURNS TABLE (total_rows BIGINT, valid_rows BIGINT, duplicate_rows BIGINT, failed_rows BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    COALESCE(sum(lu.total_rows), 0)::BIGINT,
    COALESCE(sum(lu.valid_rows), 0)::BIGINT,
    COALESCE(sum(lu.duplicate_rows), 0)::BIGINT,
    COALESCE(sum(lu.failed_rows), 0)::BIGINT
  FROM public.lead_uploads lu
  WHERE (p_uploader_id IS NULL OR lu.uploader_id = p_uploader_id);
$$;

-- Leads grouped by source with qualification split (lead source report).
CREATE OR REPLACE FUNCTION public.rpc_lead_source_summary(
  p_handler_id UUID DEFAULT NULL,
  p_team_id UUID DEFAULT NULL
)
RETURNS TABLE (lead_source TEXT, total BIGINT, hot BIGINT, warm BIGINT, cold BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    COALESCE(NULLIF(l.lead_source, ''), 'unknown'),
    count(*)::BIGINT,
    (count(*) FILTER (WHERE l.status = 'hot'))::BIGINT,
    (count(*) FILTER (WHERE l.status = 'warm'))::BIGINT,
    (count(*) FILTER (WHERE l.status NOT IN ('hot', 'warm')))::BIGINT
  FROM public.leads l
  WHERE (p_handler_id IS NULL OR l.current_handler_id = p_handler_id)
    AND (p_team_id IS NULL OR l.team_id = p_team_id)
  GROUP BY 1;
$$;

-- Call counts per employee (team leaderboard).
CREATE OR REPLACE FUNCTION public.rpc_call_stats_by_performer(p_performer_ids UUID[])
RETURNS TABLE (performer_id UUID, calls BIGINT, connected BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    a.performer_id,
    count(*)::BIGINT,
    (count(*) FILTER (WHERE a.call_outcome IN ('connected', 'interested')))::BIGINT
  FROM public.activities a
  WHERE a.activity_type = 'call'
    AND a.performer_id = ANY (p_performer_ids)
  GROUP BY a.performer_id;
$$;

-- Won deals per owner (team leaderboard).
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
    AND d.owner_id = ANY (p_owner_ids)
  GROUP BY d.owner_id;
$$;

-- Global duplicate-fingerprint existence check for lead imports.
CREATE OR REPLACE FUNCTION public.rpc_existing_lead_fingerprints(p_fingerprints TEXT[])
RETURNS TABLE (duplicate_fingerprint TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.app_is_active()
     OR public.app_role() NOT IN ('admin', 'ops_manager', 'manager', 'sdr', 'sales') THEN
    RAISE EXCEPTION 'Not authorized to check lead duplicates' USING ERRCODE = '42501';
  END IF;
  IF coalesce(array_length(p_fingerprints, 1), 0) > 1000 THEN
    RAISE EXCEPTION 'At most 1000 fingerprints per call' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT l.duplicate_fingerprint
  FROM public.leads l
  WHERE l.duplicate_fingerprint = ANY (p_fingerprints);
END;
$$;

-- Callable by signed-in employees only.
REVOKE ALL ON FUNCTION public.rpc_deal_stage_summary(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_lead_upload_totals(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_lead_source_summary(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_call_stats_by_performer(UUID[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_won_deals_by_owner(UUID[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_existing_lead_fingerprints(TEXT[]) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.rpc_deal_stage_summary(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_lead_upload_totals(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_lead_source_summary(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_call_stats_by_performer(UUID[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_won_deals_by_owner(UUID[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_existing_lead_fingerprints(TEXT[]) TO authenticated;
