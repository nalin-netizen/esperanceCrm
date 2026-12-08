-- ============================================================================
-- Esperance Operating System (EOS)
-- Migration 0017: Planner & Board Enhancements (Additive Only)
--
-- Extends public.work_items so personal tasks and scheduled planner events/
-- reminders share one single source of truth (zero task duplication), and
-- adds per-employee workspace preferences for saved Planner views, visible
-- calendar categories, Board favourite flag, and customizable personal lists.
-- ============================================================================

ALTER TABLE public.work_items
  ADD COLUMN IF NOT EXISTS item_kind TEXT NOT NULL DEFAULT 'task'
    CHECK (item_kind IN ('task', 'event', 'reminder')),
  ADD COLUMN IF NOT EXISTS start_date DATE,
  ADD COLUMN IF NOT EXISTS end_time TIME,
  ADD COLUMN IF NOT EXISTS is_all_day BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS reminder_minutes INTEGER
    CHECK (reminder_minutes IS NULL OR (reminder_minutes >= 0 AND reminder_minutes <= 10080)),
  ADD COLUMN IF NOT EXISTS custom_list_id TEXT
    CHECK (custom_list_id IS NULL OR char_length(custom_list_id) <= 64),
  ADD COLUMN IF NOT EXISTS tag_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
  ADD COLUMN IF NOT EXISTS attachment_ids UUID[] NOT NULL DEFAULT '{}'::uuid[];

CREATE INDEX IF NOT EXISTS idx_work_items_owner_start_due
  ON public.work_items(owner_id, start_date, due_date)
  WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS public.user_workspace_preferences (
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  planner_default_view TEXT NOT NULL DEFAULT 'month'
    CHECK (planner_default_view IN ('month', 'week', 'day', 'agenda')),
  planner_visible_categories TEXT[] NOT NULL DEFAULT ARRAY[
    'task',
    'event',
    'meeting',
    'follow_up',
    'daily_report',
    'onboarding',
    'commercial',
    'interview'
  ],
  board_favorite BOOLEAN NOT NULL DEFAULT false,
  board_columns JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(board_columns) = 'array' AND jsonb_array_length(board_columns) <= 24),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_user_workspace_preferences_updated_at ON public.user_workspace_preferences;
CREATE TRIGGER trg_user_workspace_preferences_updated_at
  BEFORE UPDATE ON public.user_workspace_preferences
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

ALTER TABLE public.user_workspace_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_workspace_preferences_select ON public.user_workspace_preferences;
CREATE POLICY user_workspace_preferences_select ON public.user_workspace_preferences FOR SELECT
  USING ((SELECT public.app_is_active()) AND user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS user_workspace_preferences_upsert ON public.user_workspace_preferences;
CREATE POLICY user_workspace_preferences_upsert ON public.user_workspace_preferences FOR INSERT
  WITH CHECK ((SELECT public.app_is_active()) AND user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS user_workspace_preferences_update ON public.user_workspace_preferences;
CREATE POLICY user_workspace_preferences_update ON public.user_workspace_preferences FOR UPDATE
  USING ((SELECT public.app_is_active()) AND user_id = (SELECT auth.uid()))
  WITH CHECK ((SELECT public.app_is_active()) AND user_id = (SELECT auth.uid()));
