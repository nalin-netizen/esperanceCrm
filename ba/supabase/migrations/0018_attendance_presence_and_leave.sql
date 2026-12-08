-- ============================================================================
-- Esperance Operating System (EOS)
-- Migration 0018: Employee Sessions, Attendance, Schedules, Leave, WFH & Presence
-- ============================================================================

-- 1. Employee Login/Activity Sessions (never fabricates logout_at)
CREATE TABLE IF NOT EXISTS public.employee_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  session_key TEXT,
  login_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_confirmed_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  logout_at TIMESTAMPTZ,
  logout_type TEXT CHECK (logout_type IS NULL OR logout_type IN ('explicit_logout', 'timeout', 'admin_revoked')),
  ip_address TEXT,
  user_agent TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employee_sessions_user_active ON public.employee_sessions(user_id, is_active, login_at DESC);
CREATE INDEX IF NOT EXISTS idx_employee_sessions_login_at ON public.employee_sessions(login_at DESC);

-- 2. Configurable Work Schedules / Shifts
CREATE TABLE IF NOT EXISTS public.work_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  team_id UUID REFERENCES public.teams(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  is_default BOOLEAN NOT NULL DEFAULT false,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  shift_start_time TEXT NOT NULL DEFAULT '09:30',
  shift_end_time TEXT NOT NULL DEFAULT '18:30',
  grace_minutes INTEGER NOT NULL DEFAULT 15 CHECK (grace_minutes >= 0 AND grace_minutes <= 180),
  half_day_minutes INTEGER NOT NULL DEFAULT 240 CHECK (half_day_minutes >= 60 AND half_day_minutes <= 600),
  full_day_minutes INTEGER NOT NULL DEFAULT 480 CHECK (full_day_minutes >= 120 AND full_day_minutes <= 900),
  weekly_off_days INTEGER[] NOT NULL DEFAULT '{0,6}',
  allow_wfh BOOLEAN NOT NULL DEFAULT true,
  require_location_selection BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id)
);

-- 3. Company Holidays (synced/compatible with working_calendars)
CREATE TABLE IF NOT EXISTS public.company_holidays (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  holiday_date DATE NOT NULL UNIQUE,
  name TEXT NOT NULL,
  holiday_type TEXT NOT NULL DEFAULT 'public' CHECK (holiday_type IN ('public', 'company', 'optional')),
  is_mandatory BOOLEAN NOT NULL DEFAULT true,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id)
);

CREATE INDEX IF NOT EXISTS idx_company_holidays_date ON public.company_holidays(holiday_date ASC);

-- 4. Daily Attendance Summary Records (1 row per employee per IST date)
CREATE TABLE IF NOT EXISTS public.attendance_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  attendance_date DATE NOT NULL,
  schedule_id UUID REFERENCES public.work_schedules(id) ON DELETE SET NULL,
  first_check_in_at TIMESTAMPTZ,
  last_check_out_at TIMESTAMPTZ,
  is_checked_in BOOLEAN NOT NULL DEFAULT false,
  gross_work_minutes INTEGER NOT NULL DEFAULT 0 CHECK (gross_work_minutes >= 0),
  break_minutes INTEGER NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  net_work_minutes INTEGER NOT NULL DEFAULT 0 CHECK (net_work_minutes >= 0),
  overtime_minutes INTEGER NOT NULL DEFAULT 0 CHECK (overtime_minutes >= 0),
  late_minutes INTEGER NOT NULL DEFAULT 0 CHECK (late_minutes >= 0),
  early_leave_minutes INTEGER NOT NULL DEFAULT 0 CHECK (early_leave_minutes >= 0),
  status TEXT NOT NULL DEFAULT 'present' CHECK (
    status IN ('present', 'late_check_in', 'early_check_out', 'absent', 'half_day', 'on_leave', 'holiday', 'weekly_off', 'pending_review')
  ),
  work_location TEXT NOT NULL DEFAULT 'not_confirmed' CHECK (
    work_location IN ('in_office', 'work_from_home', 'out_of_office', 'client_location', 'on_leave', 'not_confirmed')
  ),
  needs_review BOOLEAN NOT NULL DEFAULT false,
  notes TEXT,
  reviewed_by UUID REFERENCES public.profiles(id),
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, attendance_date)
);

CREATE INDEX IF NOT EXISTS idx_attendance_records_date_status ON public.attendance_records(attendance_date DESC, status);
CREATE INDEX IF NOT EXISTS idx_attendance_records_user_date ON public.attendance_records(user_id, attendance_date DESC);

-- 5. Attendance Check-In / Check-Out Intervals (supports multiple segments/day)
CREATE TABLE IF NOT EXISTS public.attendance_intervals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id UUID NOT NULL REFERENCES public.attendance_records(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  attendance_date DATE NOT NULL,
  check_in_at TIMESTAMPTZ NOT NULL,
  check_out_at TIMESTAMPTZ,
  work_location TEXT NOT NULL DEFAULT 'in_office' CHECK (
    work_location IN ('in_office', 'work_from_home', 'out_of_office', 'client_location', 'on_leave', 'not_confirmed')
  ),
  source TEXT NOT NULL DEFAULT 'manual_button' CHECK (source IN ('manual_button', 'session_auto', 'correction')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_attendance_interval_order CHECK (check_out_at IS NULL OR check_out_at >= check_in_at)
);

CREATE INDEX IF NOT EXISTS idx_attendance_intervals_record ON public.attendance_intervals(attendance_id, check_in_at ASC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_open_interval_user ON public.attendance_intervals(user_id) WHERE check_out_at IS NULL;

-- 6. Attendance Breaks (prevents overlapping/double active breaks)
CREATE TABLE IF NOT EXISTS public.attendance_breaks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id UUID NOT NULL REFERENCES public.attendance_records(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  attendance_date DATE NOT NULL,
  break_type TEXT NOT NULL DEFAULT 'short_break' CHECK (break_type IN ('short_break', 'lunch', 'personal', 'meeting_break')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  duration_minutes INTEGER NOT NULL DEFAULT 0 CHECK (duration_minutes >= 0),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_attendance_break_order CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE INDEX IF NOT EXISTS idx_attendance_breaks_record ON public.attendance_breaks(attendance_id, started_at ASC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_open_break_user ON public.attendance_breaks(user_id) WHERE ended_at IS NULL;

-- 7. WFH, Out of Office & Client Visit Requests
CREATE TABLE IF NOT EXISTS public.work_arrangements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  arrangement_type TEXT NOT NULL CHECK (arrangement_type IN ('work_from_home', 'out_of_office', 'client_location', 'onsite_visit')),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  start_time TEXT,
  end_time TEXT,
  location_label TEXT,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  approver_id UUID REFERENCES public.profiles(id),
  reviewed_by UUID REFERENCES public.profiles(id),
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_arrangement_dates CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_work_arrangements_user_dates ON public.work_arrangements(user_id, start_date DESC, status);

-- 8. Leave Requests
CREATE TABLE IF NOT EXISTS public.leave_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  leave_type TEXT NOT NULL CHECK (leave_type IN ('casual', 'sick', 'earned', 'unpaid', 'optional_holiday', 'compensatory')),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  is_half_day BOOLEAN NOT NULL DEFAULT false,
  half_day_part TEXT CHECK (half_day_part IS NULL OR half_day_part IN ('first_half', 'second_half')),
  total_days NUMERIC(4, 1) NOT NULL DEFAULT 1.0 CHECK (total_days > 0),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  approver_id UUID REFERENCES public.profiles(id),
  reviewed_by UUID REFERENCES public.profiles(id),
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_leave_dates CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_leave_requests_user_dates ON public.leave_requests(user_id, start_date DESC, status);

-- 9. Attendance Corrections Workflow
CREATE TABLE IF NOT EXISTS public.attendance_corrections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id UUID REFERENCES public.attendance_records(id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  attendance_date DATE NOT NULL,
  requested_check_in_at TIMESTAMPTZ,
  requested_check_out_at TIMESTAMPTZ,
  requested_break_minutes INTEGER CHECK (requested_break_minutes IS NULL OR requested_break_minutes >= 0),
  requested_location TEXT CHECK (
    requested_location IS NULL OR requested_location IN ('in_office', 'work_from_home', 'out_of_office', 'client_location', 'on_leave', 'not_confirmed')
  ),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by UUID REFERENCES public.profiles(id),
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_attendance_corrections_user_status ON public.attendance_corrections(user_id, status, attendance_date DESC);

-- 10. Real-Time / Heartbeat Employee Status State (Presence, Location, Availability)
CREATE TABLE IF NOT EXISTS public.employee_status_state (
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  presence_status TEXT NOT NULL DEFAULT 'offline' CHECK (presence_status IN ('online', 'away', 'offline')),
  presence_override TEXT CHECK (presence_override IS NULL OR presence_override IN ('online', 'away', 'offline')),
  work_location TEXT NOT NULL DEFAULT 'not_confirmed' CHECK (
    work_location IN ('in_office', 'work_from_home', 'out_of_office', 'client_location', 'on_leave', 'not_confirmed')
  ),
  location_confirmed_at TIMESTAMPTZ,
  availability_status TEXT NOT NULL DEFAULT 'checked_out' CHECK (
    availability_status IN ('available', 'busy', 'in_meeting', 'on_break', 'do_not_disturb', 'checked_out', 'unavailable')
  ),
  availability_override TEXT CHECK (
    availability_override IS NULL OR availability_override IN ('available', 'busy', 'in_meeting', 'on_break', 'do_not_disturb', 'checked_out', 'unavailable')
  ),
  manual_status_note TEXT,
  is_checked_in BOOLEAN NOT NULL DEFAULT false,
  on_break BOOLEAN NOT NULL DEFAULT false,
  active_session_id UUID REFERENCES public.employee_sessions(id) ON DELETE SET NULL,
  last_seen_at TIMESTAMPTZ,
  last_heartbeat_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employee_status_presence ON public.employee_status_state(presence_status, availability_status, work_location);

-- Seed Default Work Schedule
INSERT INTO public.work_schedules (name, code, is_default, timezone, shift_start_time, shift_end_time, grace_minutes, half_day_minutes, full_day_minutes, weekly_off_days, allow_wfh, require_location_selection, is_active)
VALUES ('General Shift (IST)', 'GENERAL-IST', true, 'Asia/Kolkata', '09:30', '18:30', 15, 240, 480, '{0,6}', true, false, true)
ON CONFLICT (code) DO NOTHING;

-- Updated_at Triggers
DO $$
DECLARE tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'employee_sessions', 'work_schedules', 'company_holidays',
    'attendance_records', 'attendance_intervals', 'attendance_breaks',
    'work_arrangements', 'leave_requests', 'attendance_corrections',
    'employee_status_state'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_updated_at ON public.%I;', tbl, tbl);
    EXECUTE format('CREATE TRIGGER trg_%s_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();', tbl, tbl);
  END LOOP;
END $$;

-- ============================================================================
-- Row Level Security (InitPlan pattern per Migration 0009)
-- ============================================================================
ALTER TABLE public.employee_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_holidays ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_intervals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_breaks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_arrangements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_status_state ENABLE ROW LEVEL SECURITY;

-- Schedules & Holidays: readable by active users, writable by Admin/HR
DROP POLICY IF EXISTS work_schedules_select ON public.work_schedules;
CREATE POLICY work_schedules_select ON public.work_schedules FOR SELECT
  USING ((SELECT public.app_is_active()));
DROP POLICY IF EXISTS work_schedules_write ON public.work_schedules;
CREATE POLICY work_schedules_write ON public.work_schedules FOR ALL
  USING ((SELECT public.app_is_active()) AND (SELECT public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((SELECT public.app_is_active()) AND (SELECT public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS company_holidays_select ON public.company_holidays;
CREATE POLICY company_holidays_select ON public.company_holidays FOR SELECT
  USING ((SELECT public.app_is_active()));
DROP POLICY IF EXISTS company_holidays_write ON public.company_holidays;
CREATE POLICY company_holidays_write ON public.company_holidays FOR ALL
  USING ((SELECT public.app_is_active()) AND (SELECT public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((SELECT public.app_is_active()) AND (SELECT public.app_role()) IN ('admin', 'hr'));

-- Employee Status State: active employees can read directory presence, update own state (admin/hr can manage)
DROP POLICY IF EXISTS employee_status_state_select ON public.employee_status_state;
CREATE POLICY employee_status_state_select ON public.employee_status_state FOR SELECT
  USING ((SELECT public.app_is_active()));
DROP POLICY IF EXISTS employee_status_state_write ON public.employee_status_state;
CREATE POLICY employee_status_state_write ON public.employee_status_state FOR ALL
  USING (
    (SELECT public.app_is_active()) AND (
      user_id = (SELECT auth.uid())
      OR (SELECT public.app_role()) IN ('admin', 'hr')
    )
  )
  WITH CHECK (
    (SELECT public.app_is_active()) AND (
      user_id = (SELECT auth.uid())
      OR (SELECT public.app_role()) IN ('admin', 'hr')
    )
  );

-- Own + Team/Report/HR/Admin Read/Write for Attendance, Sessions, Intervals, Breaks, Leave, Arrangements, Corrections
DO $$
DECLARE tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'employee_sessions', 'attendance_records', 'attendance_intervals',
    'attendance_breaks', 'work_arrangements', 'leave_requests', 'attendance_corrections'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I_select ON public.%I;', tbl, tbl);
    EXECUTE format($pol$
      CREATE POLICY %I_select ON public.%I FOR SELECT
      USING (
        (SELECT public.app_is_active()) AND (
          user_id = (SELECT auth.uid())
          OR (SELECT public.app_role()) IN ('admin', 'hr', 'ops_manager')
          OR ((SELECT public.app_role()) = 'manager' AND public.is_my_report(user_id))
        )
      );
    $pol$, tbl, tbl);

    EXECUTE format('DROP POLICY IF EXISTS %I_insert ON public.%I;', tbl, tbl);
    EXECUTE format($pol$
      CREATE POLICY %I_insert ON public.%I FOR INSERT
      WITH CHECK (
        (SELECT public.app_is_active()) AND (
          user_id = (SELECT auth.uid())
          OR (SELECT public.app_role()) IN ('admin', 'hr')
        )
      );
    $pol$, tbl, tbl);

    EXECUTE format('DROP POLICY IF EXISTS %I_update ON public.%I;', tbl, tbl);
    EXECUTE format($pol$
      CREATE POLICY %I_update ON public.%I FOR UPDATE
      USING (
        (SELECT public.app_is_active()) AND (
          user_id = (SELECT auth.uid())
          OR (SELECT public.app_role()) IN ('admin', 'hr', 'ops_manager')
          OR ((SELECT public.app_role()) = 'manager' AND public.is_my_report(user_id))
        )
      )
      WITH CHECK (
        (SELECT public.app_is_active()) AND (
          user_id = (SELECT auth.uid())
          OR (SELECT public.app_role()) IN ('admin', 'hr', 'ops_manager')
          OR ((SELECT public.app_role()) = 'manager' AND public.is_my_report(user_id))
        )
      );
    $pol$, tbl, tbl);
  END LOOP;
END $$;
