-- ============================================================================
-- Esperance Operating System (EOS)
-- Migration 0032: Harden the work review flow (follows 0031)
--
--   1. Review settings (needs review / reviewer) can only be changed by the
--      person who assigned the work, or an Admin; never by the assignee
--      through a direct table write. The reviewer cannot change while a
--      submission is waiting, and can never be the person doing the work.
--   2. While a submission is waiting for review the work itself is frozen
--      (title, description, checklist, files, acceptance criteria, list,
--      archive), so the reviewer decides on exactly what was submitted.
--   3. The reviewer and the assigner can open files the assignee attached to
--      that work (never HR-confidential files, never someone else's files).
--   4. Submitting writes an audit_log row, and a submission can only attach
--      the submitter's own files.
-- Forward-only. Existing data is unaffected.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1 + 2. Guard trigger
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_work_items_review_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_rpc BOOLEAN := COALESCE(current_setting('eos.work_review_rpc', true), '') = 'on';
  v_uid UUID := auth.uid();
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
    IF NEW.review_required AND NEW.reviewer_id = NEW.owner_id THEN
      RAISE EXCEPTION 'The reviewer can''t be the person doing the work.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF v_rpc THEN
    RETURN NEW;
  END IF;

  IF NEW.review_status IS DISTINCT FROM OLD.review_status
     OR NEW.submission_version IS DISTINCT FROM OLD.submission_version
     OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
     OR NEW.approved_at IS DISTINCT FROM OLD.approved_at THEN
    RAISE EXCEPTION 'Review status can only change through submit / review actions.' USING ERRCODE = '42501';
  END IF;

  -- Signed-in users only; service-role maintenance (auth.uid() IS NULL) is not restricted here.
  IF v_uid IS NOT NULL THEN
    IF (NEW.review_required IS DISTINCT FROM OLD.review_required OR NEW.reviewer_id IS DISTINCT FROM OLD.reviewer_id)
       AND v_uid IS DISTINCT FROM OLD.created_by
       AND COALESCE(public.app_role(), '') <> 'admin' THEN
      RAISE EXCEPTION 'Only the person who assigned this work can change its review settings.' USING ERRCODE = '42501';
    END IF;

    IF OLD.review_required AND OLD.review_status = 'submitted' AND (
         NEW.reviewer_id IS DISTINCT FROM OLD.reviewer_id
      OR NEW.title IS DISTINCT FROM OLD.title
      OR NEW.description IS DISTINCT FROM OLD.description
      OR NEW.checklist IS DISTINCT FROM OLD.checklist
      OR NEW.attachment_ids IS DISTINCT FROM OLD.attachment_ids
      OR NEW.acceptance_criteria IS DISTINCT FROM OLD.acceptance_criteria
      OR NEW.list_key IS DISTINCT FROM OLD.list_key
      OR NEW.archived_at IS DISTINCT FROM OLD.archived_at
    ) THEN
      RAISE EXCEPTION 'This work is waiting for review and can''t be changed until the reviewer decides.' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.review_required AND NEW.reviewer_id = NEW.owner_id THEN
    RAISE EXCEPTION 'The reviewer can''t be the person doing the work.' USING ERRCODE = '23514';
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
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Reviewer / assigner can read the assignee's attachments on that work
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_work_items_attachment_ids ON public.work_items USING gin (attachment_ids);
CREATE INDEX IF NOT EXISTS idx_work_item_submissions_attachment_ids ON public.work_item_submissions USING gin (attachment_ids);

DROP POLICY IF EXISTS files_select ON public.files;
CREATE POLICY files_select ON public.files FOR SELECT
  USING (
    public.app_is_active() AND (
      public.app_role() = 'admin'
      OR (bucket_scope = 'hr_confidential' AND public.app_role() = 'hr')
      OR (bucket_scope = 'private' AND (owner_id = auth.uid() OR public.app_role() = 'ops_manager'))
      OR owner_id = auth.uid()
      OR (
        bucket_scope <> 'hr_confidential' AND (
          EXISTS (
            SELECT 1 FROM public.work_items w
             WHERE w.attachment_ids @> ARRAY[files.id]
               AND w.owner_id = files.owner_id
               AND w.archived_at IS NULL
               AND (w.reviewer_id = auth.uid() OR w.created_by = auth.uid())
          )
          OR EXISTS (
            SELECT 1 FROM public.work_item_submissions s
              JOIN public.work_items w ON w.id = s.work_item_id
             WHERE s.attachment_ids @> ARRAY[files.id]
               AND s.submitted_by = files.owner_id
               AND (w.reviewer_id = auth.uid() OR w.created_by = auth.uid() OR s.decided_by = auth.uid())
          )
        )
      )
    )
  );

-- ---------------------------------------------------------------------------
-- 4. Submit RPC: own files only, and an audit row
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
  v_files UUID[] := COALESCE(p_attachment_ids, '{}'::uuid[]);
  v_foreign INTEGER;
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
  SELECT count(*) INTO v_foreign
    FROM unnest(v_files) AS f(id)
   WHERE NOT EXISTS (SELECT 1 FROM public.files x WHERE x.id = f.id AND x.owner_id = auth.uid());
  IF v_foreign > 0 THEN
    RAISE EXCEPTION 'You can only attach files you uploaded.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.work_item_submissions (work_item_id, version, submitted_by, note, attachment_ids)
  VALUES (v_item.id, v_item.submission_version + 1, auth.uid(), NULLIF(btrim(p_note), ''), v_files)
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

  INSERT INTO public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, after_data)
  VALUES (auth.uid(), public.app_role(), 'work.review_submitted', 'work_item', v_item.id, NULLIF(btrim(p_note), ''),
          jsonb_build_object('version', v_sub.version, 'attachments', cardinality(v_files)));

  RETURN v_sub;
END;
$$;

REVOKE ALL ON FUNCTION public.work_item_submit_for_review(UUID, INTEGER, TEXT, UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_item_submit_for_review(UUID, INTEGER, TEXT, UUID[]) TO authenticated;
