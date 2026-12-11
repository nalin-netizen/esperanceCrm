-- ============================================================================
-- Esperance Operating System (EOS)
-- Migration 0031: Work assignment review flow on the existing work_items
--
-- Extends public.work_items (already the single record behind Board, My Work,
-- Planner, reminders and improvement actions) with:
--   * work type, acceptance criteria, estimated effort
--   * an optional review step with a named reviewer
--   * versioned submissions (work_item_submissions) that are never overwritten
--   * atomic, idempotent RPCs for submit / approve / request changes / reject
--   * a guard so a review-required card cannot be moved to Done (e.g. by drag
--     and drop) until it is approved, and review fields cannot be edited
--     directly, only through the RPCs.
-- Comments and the activity timeline keep using public.work_item_activity.
-- Forward-only and additive: existing rows default to review not required.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
ALTER TABLE public.work_items
  ADD COLUMN IF NOT EXISTS work_type TEXT NOT NULL DEFAULT 'general'
    CHECK (work_type ~ '^[a-z][a-z0-9_]{1,39}$'),
  ADD COLUMN IF NOT EXISTS acceptance_criteria TEXT
    CHECK (acceptance_criteria IS NULL OR char_length(acceptance_criteria) <= 4000),
  ADD COLUMN IF NOT EXISTS estimated_minutes INTEGER
    CHECK (estimated_minutes IS NULL OR (estimated_minutes > 0 AND estimated_minutes <= 100000)),
  ADD COLUMN IF NOT EXISTS review_required BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reviewer_id UUID REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'not_required'
    CHECK (review_status IN ('not_required', 'pending_submission', 'submitted', 'changes_requested', 'approved', 'rejected')),
  ADD COLUMN IF NOT EXISTS submission_version INTEGER NOT NULL DEFAULT 0 CHECK (submission_version >= 0),
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;

DO $$ BEGIN
  ALTER TABLE public.work_items ADD CONSTRAINT work_items_review_needs_reviewer
    CHECK (NOT review_required OR reviewer_id IS NOT NULL);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.work_items ADD CONSTRAINT work_items_review_status_consistent
    CHECK ((review_required AND review_status <> 'not_required') OR (NOT review_required AND review_status = 'not_required'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_work_items_review_queue
  ON public.work_items(reviewer_id, review_status)
  WHERE archived_at IS NULL AND review_required;

-- ---------------------------------------------------------------------------
-- 2. Versioned submissions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.work_item_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  work_item_id UUID NOT NULL REFERENCES public.work_items(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version >= 1),
  submitted_by UUID NOT NULL REFERENCES public.profiles(id),
  note TEXT CHECK (note IS NULL OR char_length(note) <= 4000),
  attachment_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decision TEXT NOT NULL DEFAULT 'pending'
    CHECK (decision IN ('pending', 'approved', 'changes_requested', 'rejected')),
  decided_by UUID REFERENCES public.profiles(id),
  decided_at TIMESTAMPTZ,
  feedback TEXT CHECK (feedback IS NULL OR char_length(feedback) <= 4000),
  rating SMALLINT CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
  revision_due_date DATE,
  CONSTRAINT uq_work_item_submission_version UNIQUE (work_item_id, version),
  CONSTRAINT work_item_submission_decided CHECK ((decision = 'pending') = (decided_at IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_work_item_submissions_item ON public.work_item_submissions(work_item_id, version DESC);

ALTER TABLE public.work_item_submissions ENABLE ROW LEVEL SECURITY;

-- Visible to anyone who can see the parent work item (work_items RLS applies inside EXISTS).
DROP POLICY IF EXISTS work_item_submissions_select ON public.work_item_submissions;
CREATE POLICY work_item_submissions_select ON public.work_item_submissions FOR SELECT
  USING ((SELECT public.app_is_active()) AND EXISTS (SELECT 1 FROM public.work_items w WHERE w.id = work_item_id));
-- No INSERT/UPDATE/DELETE policies: rows are written only by the RPCs below.

-- ---------------------------------------------------------------------------
-- 3. Reviewers can read the work they review
-- ---------------------------------------------------------------------------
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
        )
      )
    )
  );

-- ---------------------------------------------------------------------------
-- 4. Guard: review fields only change through the RPCs; no Done before approval
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_work_items_review_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_rpc BOOLEAN := COALESCE(current_setting('eos.work_review_rpc', true), '') = 'on';
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.review_required THEN
      NEW.review_status := 'pending_submission';
    ELSE
      NEW.review_status := 'not_required';
    END IF;
    NEW.submission_version := 0;
    NEW.approved_by := NULL;
    NEW.approved_at := NULL;
    IF NEW.review_required AND NEW.list_key = 'done' THEN
      RAISE EXCEPTION 'Work that needs review cannot be created as done.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NOT v_rpc THEN
    IF NEW.review_status IS DISTINCT FROM OLD.review_status
       OR NEW.submission_version IS DISTINCT FROM OLD.submission_version
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at THEN
      RAISE EXCEPTION 'Review status can only change through submit / review actions.' USING ERRCODE = '42501';
    END IF;
    -- Turning review on or off resets the state (only before anything was submitted).
    IF NEW.review_required IS DISTINCT FROM OLD.review_required THEN
      IF OLD.submission_version > 0 THEN
        RAISE EXCEPTION 'Review requirement cannot change after work was submitted.' USING ERRCODE = '23514';
      END IF;
      NEW.review_status := CASE WHEN NEW.review_required THEN 'pending_submission' ELSE 'not_required' END;
    END IF;
    IF NEW.review_required AND NEW.list_key = 'done' AND NEW.review_status <> 'approved' THEN
      RAISE EXCEPTION 'This work needs reviewer approval before it can be marked done.' USING ERRCODE = '23514';
    END IF;
    -- Reopening approved work sends it back for a new submission.
    IF NEW.review_required AND OLD.review_status = 'approved' AND NEW.list_key <> 'done' THEN
      NEW.review_status := 'pending_submission';
      NEW.approved_by := NULL;
      NEW.approved_at := NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_work_items_review_guard ON public.work_items;
CREATE TRIGGER trg_work_items_review_guard
  BEFORE INSERT OR UPDATE ON public.work_items
  FOR EACH ROW EXECUTE FUNCTION public.tg_work_items_review_guard();

-- ---------------------------------------------------------------------------
-- 5. RPC: submit for review (owner only; idempotent on expected version)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.work_item_submit_for_review(
  p_work_item_id UUID,
  p_expected_version INTEGER,
  p_note TEXT DEFAULT NULL,
  p_attachment_ids UUID[] DEFAULT '{}'::uuid[]
)
RETURNS public.work_item_submissions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item public.work_items;
  v_sub public.work_item_submissions;
  v_open_checklist INTEGER;
BEGIN
  IF NOT public.app_is_active() THEN
    RAISE EXCEPTION 'Your account is not active.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_item FROM public.work_items WHERE id = p_work_item_id FOR UPDATE;
  IF NOT FOUND OR v_item.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'Work item not found.' USING ERRCODE = 'P0002';
  END IF;
  IF v_item.owner_id <> auth.uid() THEN
    RAISE EXCEPTION 'Only the assigned employee can submit this work.' USING ERRCODE = '42501';
  END IF;
  IF NOT v_item.review_required THEN
    RAISE EXCEPTION 'This work does not need review; mark it done instead.' USING ERRCODE = '23514';
  END IF;
  IF v_item.submission_version <> p_expected_version THEN
    RAISE EXCEPTION 'This work changed since you opened it. Reload and try again.' USING ERRCODE = '40001';
  END IF;
  IF v_item.review_status NOT IN ('pending_submission', 'changes_requested') THEN
    RAISE EXCEPTION 'This work is already % and cannot be submitted now.', replace(v_item.review_status, '_', ' ') USING ERRCODE = '23514';
  END IF;
  SELECT count(*) INTO v_open_checklist
    FROM jsonb_array_elements(v_item.checklist) c
    WHERE COALESCE((c->>'done')::boolean, false) = false;
  IF v_open_checklist > 0 THEN
    RAISE EXCEPTION 'Complete all % open checklist item(s) before submitting.', v_open_checklist USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.work_item_submissions (work_item_id, version, submitted_by, note, attachment_ids)
  VALUES (v_item.id, v_item.submission_version + 1, auth.uid(), NULLIF(btrim(p_note), ''), COALESCE(p_attachment_ids, '{}'::uuid[]))
  RETURNING * INTO v_sub;

  PERFORM set_config('eos.work_review_rpc', 'on', true);
  UPDATE public.work_items
     SET review_status = 'submitted',
         submission_version = v_sub.version,
         list_key = 'waiting',
         version = version + 1,
         updated_at = now()
   WHERE id = v_item.id;
  PERFORM set_config('eos.work_review_rpc', '', true);

  INSERT INTO public.work_item_activity (work_item_id, author_id, kind, body)
  VALUES (v_item.id, auth.uid(), 'event', format('Submitted version %s for review', v_sub.version));

  INSERT INTO public.notifications (recipient_id, category, event_type, title, message, entity_type, entity_id, action_url)
  VALUES (v_item.reviewer_id, 'reviews', 'work.submitted', 'Work submitted for review',
          format('"%s" (version %s) is waiting for your review.', v_item.title, v_sub.version),
          'work_item', v_item.id, '/board?item=' || v_item.id);

  RETURN v_sub;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. RPC: review decision (reviewer or Admin; one decision per version)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.work_item_review_decide(
  p_work_item_id UUID,
  p_version INTEGER,
  p_decision TEXT,
  p_feedback TEXT DEFAULT NULL,
  p_rating SMALLINT DEFAULT NULL,
  p_revision_due_date DATE DEFAULT NULL
)
RETURNS public.work_item_submissions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item public.work_items;
  v_sub public.work_item_submissions;
  v_feedback TEXT := NULLIF(btrim(p_feedback), '');
BEGIN
  IF NOT public.app_is_active() THEN
    RAISE EXCEPTION 'Your account is not active.' USING ERRCODE = '42501';
  END IF;
  IF p_decision NOT IN ('approved', 'changes_requested', 'rejected') THEN
    RAISE EXCEPTION 'Unknown review decision.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_item FROM public.work_items WHERE id = p_work_item_id FOR UPDATE;
  IF NOT FOUND OR v_item.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'Work item not found.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT (v_item.reviewer_id = auth.uid() OR public.app_role() = 'admin') THEN
    RAISE EXCEPTION 'Only the assigned reviewer or an Admin can review this work.' USING ERRCODE = '42501';
  END IF;
  IF v_item.owner_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot review your own submission.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_sub FROM public.work_item_submissions
   WHERE work_item_id = v_item.id AND version = p_version FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Submission version % not found.', p_version USING ERRCODE = 'P0002';
  END IF;
  -- Idempotency / double-click / two reviewers: only the current pending version can be decided once.
  IF v_sub.decision <> 'pending' OR v_item.submission_version <> p_version OR v_item.review_status <> 'submitted' THEN
    RAISE EXCEPTION 'This submission was already reviewed (%).', replace(v_sub.decision, '_', ' ') USING ERRCODE = '40001';
  END IF;
  IF p_decision IN ('changes_requested', 'rejected') AND (v_feedback IS NULL OR char_length(v_feedback) < 10) THEN
    RAISE EXCEPTION 'Explain what needs to change (at least 10 characters).' USING ERRCODE = '23514';
  END IF;
  IF p_decision = 'changes_requested' AND p_revision_due_date IS NOT NULL AND p_revision_due_date < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'Revision due date cannot be in the past.' USING ERRCODE = '23514';
  END IF;

  UPDATE public.work_item_submissions
     SET decision = p_decision, decided_by = auth.uid(), decided_at = now(),
         feedback = v_feedback, rating = p_rating,
         revision_due_date = CASE WHEN p_decision = 'changes_requested' THEN p_revision_due_date END
   WHERE id = v_sub.id
  RETURNING * INTO v_sub;

  PERFORM set_config('eos.work_review_rpc', 'on', true);
  UPDATE public.work_items
     SET review_status = p_decision,
         list_key = CASE p_decision WHEN 'approved' THEN 'done' WHEN 'changes_requested' THEN 'in_progress' ELSE 'blocked' END,
         completed_at = CASE WHEN p_decision = 'approved' THEN now() ELSE NULL END,
         approved_by = CASE WHEN p_decision = 'approved' THEN auth.uid() END,
         approved_at = CASE WHEN p_decision = 'approved' THEN now() END,
         due_date = CASE WHEN p_decision = 'changes_requested' AND p_revision_due_date IS NOT NULL THEN p_revision_due_date ELSE due_date END,
         version = version + 1,
         updated_at = now()
   WHERE id = v_item.id;
  PERFORM set_config('eos.work_review_rpc', '', true);

  INSERT INTO public.work_item_activity (work_item_id, author_id, kind, body)
  VALUES (v_item.id, auth.uid(), 'event',
          format('%s version %s%s', CASE p_decision WHEN 'approved' THEN 'Approved' WHEN 'changes_requested' THEN 'Requested changes on' ELSE 'Rejected' END,
                 p_version, CASE WHEN v_feedback IS NOT NULL THEN ': ' || left(v_feedback, 500) ELSE '' END));

  INSERT INTO public.notifications (recipient_id, category, event_type, title, message, entity_type, entity_id, action_url)
  VALUES (v_item.owner_id, 'reviews', 'work.' || p_decision,
          CASE p_decision WHEN 'approved' THEN 'Work approved' WHEN 'changes_requested' THEN 'Changes requested' ELSE 'Work rejected' END,
          format('"%s" version %s: %s', v_item.title, p_version, replace(p_decision, '_', ' ')),
          'work_item', v_item.id, '/board?item=' || v_item.id);

  INSERT INTO public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, after_data)
  VALUES (auth.uid(), public.app_role(), 'work.review_' || p_decision, 'work_item', v_item.id, v_feedback,
          jsonb_build_object('version', p_version, 'rating', p_rating));

  RETURN v_sub;
END;
$$;

REVOKE ALL ON FUNCTION public.work_item_submit_for_review(UUID, INTEGER, TEXT, UUID[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.work_item_review_decide(UUID, INTEGER, TEXT, TEXT, SMALLINT, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_item_submit_for_review(UUID, INTEGER, TEXT, UUID[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.work_item_review_decide(UUID, INTEGER, TEXT, TEXT, SMALLINT, DATE) TO authenticated;
