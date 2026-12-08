-- ============================================================================
-- Esperance Operating System (EOS V1.1)
-- Migration 0006: Scheduled Jobs (IST / Asia/Kolkata) via pg_cron
-- ============================================================================
-- All cron expressions below are UTC mapped from Asia/Kolkata (UTC+05:30):
--   18:00 IST -> 12:30 UTC (Daily update reminder)
--   19:00 IST -> 13:30 UTC (Daily update deadline mark-missed check)
--   21:00 IST -> 15:30 UTC (Manager missed-update escalation)
--   23:00 IST -> 17:30 UTC (Daily KPI snapshot generation)
--   00:15 IST on 1st of month -> 18:45 UTC on last day / or 00:15 UTC guarded by IST date check
--   Weekly Monday 09:00 IST -> 03:30 UTC Monday (Weekly KPI digest)
--
-- Note: In environments where pg_cron is not installed, this block skips
-- gracefully while preserving the SQL helper functions for API cron triggers.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.ist_today()
RETURNS DATE
LANGUAGE sql
STABLE
AS $$
  SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date;
$$;

CREATE OR REPLACE FUNCTION public.is_ist_working_day(p_date DATE DEFAULT public.ist_today())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(
    (SELECT is_working_day FROM public.working_calendars WHERE calendar_date = p_date),
    EXTRACT(ISODOW FROM p_date) BETWEEN 1 AND 5
  );
$$;

-- Marks unsubmitted employees as missed after 7 PM IST and records idempotent run key
CREATE OR REPLACE FUNCTION public.cron_mark_missed_daily_updates()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := public.ist_today();
  v_run_key TEXT := 'mark_missed_daily_updates:' || v_today::text;
  v_count INTEGER := 0;
BEGIN
  IF NOT public.is_ist_working_day(v_today) THEN
    INSERT INTO public.job_execution_history (job_name, run_key, status, metadata, finished_at)
    VALUES ('mark_missed_daily_updates', v_run_key, 'skipped', jsonb_build_object('reason', 'non_working_day', 'date', v_today), now())
    ON CONFLICT (run_key) DO NOTHING;
    RETURN 0;
  END IF;

  INSERT INTO public.daily_updates (
    user_id, work_date, role, auto_counts, summary, accomplishments, tomorrow_plan, status
  )
  SELECT
    p.id,
    v_today,
    p.role,
    '{}'::jsonb,
    'Not submitted before 7:00 PM IST deadline',
    'Not submitted',
    'Pending',
    'not_submitted'
  FROM public.profiles p
  WHERE p.employment_status IN ('active', 'on_notice')
    AND NOT EXISTS (
      SELECT 1 FROM public.daily_updates du
      WHERE du.user_id = p.id AND du.work_date = v_today
    )
  ON CONFLICT (user_id, work_date) DO NOTHING;

  GET DIAGNOSTICS v_count = ROW_COUNT;

  INSERT INTO public.job_execution_history (job_name, run_key, status, records_processed, finished_at)
  VALUES ('mark_missed_daily_updates', v_run_key, 'succeeded', v_count, now())
  ON CONFLICT (run_key) DO NOTHING;

  RETURN v_count;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule(
      'eos_daily_deadline_mark_missed',
      '30 13 * * 1-6',
      'SELECT public.cron_mark_missed_daily_updates();'
    );
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron scheduling skipped: %', SQLERRM;
END $$;
