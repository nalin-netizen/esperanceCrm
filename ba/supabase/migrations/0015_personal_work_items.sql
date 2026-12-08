-- ============================================================================
-- Esperance Operating System (EOS)
-- Migration 0015: Personal Work Items (My Workspace, Inbox, Planner, Work Board)
--
-- Additive only: two new tables, RLS, indexes. No existing table is altered,
-- and no business record (lead, client, deal) is copied. A work item may
-- reference one business record via (related_entity_type, related_entity_id).
--
-- A work item's list_key is PERSONAL work status. Moving a card to "done"
-- never closes a deal, converts a lead or transfers a client.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.work_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id),
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  description TEXT CHECK (description IS NULL OR char_length(description) <= 5000),
  list_key TEXT NOT NULL DEFAULT 'inbox'
    CHECK (list_key IN ('inbox', 'todo', 'in_progress', 'waiting', 'blocked', 'done')),
  position DOUBLE PRECISION NOT NULL DEFAULT 0,
  priority TEXT NOT NULL DEFAULT 'none'
    CHECK (priority IN ('none', 'low', 'medium', 'high', 'critical')),
  -- Date-only + optional local (IST) time: never shifted by timezone conversion.
  due_date DATE,
  due_time TIME,
  is_private BOOLEAN NOT NULL DEFAULT false,
  checklist JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(checklist) = 'array' AND jsonb_array_length(checklist) <= 50),
  related_entity_type TEXT CHECK (related_entity_type IS NULL OR related_entity_type IN ('lead', 'client', 'deal', 'meeting')),
  related_entity_id UUID,
  completed_at TIMESTAMPTZ,
  archived_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT work_items_related_pair CHECK ((related_entity_type IS NULL) = (related_entity_id IS NULL)),
  CONSTRAINT work_items_time_needs_date CHECK (due_time IS NULL OR due_date IS NOT NULL),
  -- Work assigned by someone else is shared business work, never a private note.
  CONSTRAINT work_items_assigned_not_private CHECK (NOT is_private OR owner_id = created_by)
);

CREATE INDEX IF NOT EXISTS idx_work_items_owner_board
  ON public.work_items(owner_id, list_key, position)
  WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_work_items_owner_due
  ON public.work_items(owner_id, due_date)
  WHERE archived_at IS NULL AND due_date IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_work_items_owner_archived
  ON public.work_items(owner_id, archived_at DESC)
  WHERE archived_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_work_items_created_by
  ON public.work_items(created_by)
  WHERE created_by IS DISTINCT FROM owner_id;

-- Comments (editable by their author) and immutable events (status, due date,
-- assignment changes) in one timeline.
CREATE TABLE IF NOT EXISTS public.work_item_activity (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  work_item_id UUID NOT NULL REFERENCES public.work_items(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES public.profiles(id),
  kind TEXT NOT NULL CHECK (kind IN ('comment', 'event')),
  body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
  edited_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_work_item_activity_item
  ON public.work_item_activity(work_item_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_work_items_updated_at ON public.work_items;
CREATE TRIGGER trg_work_items_updated_at
  BEFORE UPDATE ON public.work_items
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

-- ----------------------------------------------------------------------------
-- Row Level Security (deny by default)
-- ----------------------------------------------------------------------------
ALTER TABLE public.work_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_item_activity ENABLE ROW LEVEL SECURITY;

-- Read: the owner, whoever assigned it, and (for non-private items only)
-- admin / ops manager or a manager in the owner's reporting line.
DROP POLICY IF EXISTS work_items_select ON public.work_items;
CREATE POLICY work_items_select ON public.work_items FOR SELECT
  USING (
    (SELECT public.app_is_active()) AND (
      owner_id = (SELECT auth.uid())
      OR created_by = (SELECT auth.uid())
      OR (
        NOT is_private AND (
          (SELECT public.app_role()) IN ('admin', 'ops_manager')
          OR public.is_my_report(owner_id)
        )
      )
    )
  );

-- Create: for yourself, or assign to someone you manage (admin / ops manager:
-- anyone). The creator is always the signed-in employee.
DROP POLICY IF EXISTS work_items_insert ON public.work_items;
CREATE POLICY work_items_insert ON public.work_items FOR INSERT
  WITH CHECK (
    (SELECT public.app_is_active())
    AND created_by = (SELECT auth.uid())
    AND (
      owner_id = (SELECT auth.uid())
      OR (SELECT public.app_role()) IN ('admin', 'ops_manager')
      OR public.is_my_report(owner_id)
    )
  );

-- Update: owner or assigner. Owner and creator cannot be rewritten.
DROP POLICY IF EXISTS work_items_update ON public.work_items;
CREATE POLICY work_items_update ON public.work_items FOR UPDATE
  USING (
    (SELECT public.app_is_active())
    AND (owner_id = (SELECT auth.uid()) OR created_by = (SELECT auth.uid()))
  )
  WITH CHECK (
    (SELECT public.app_is_active())
    AND (owner_id = (SELECT auth.uid()) OR created_by = (SELECT auth.uid()))
  );

-- No DELETE policy: work items are archived and restored, never hard-deleted.

CREATE OR REPLACE FUNCTION public.tg_work_items_protect_ownership()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'Work item owner and creator cannot be changed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_work_items_protect_ownership ON public.work_items;
CREATE TRIGGER trg_work_items_protect_ownership
  BEFORE UPDATE ON public.work_items
  FOR EACH ROW EXECUTE FUNCTION public.tg_work_items_protect_ownership();

-- Activity follows the visibility of its work item (the subquery is itself
-- filtered by work_items RLS).
DROP POLICY IF EXISTS work_item_activity_select ON public.work_item_activity;
CREATE POLICY work_item_activity_select ON public.work_item_activity FOR SELECT
  USING (
    (SELECT public.app_is_active())
    AND EXISTS (SELECT 1 FROM public.work_items w WHERE w.id = work_item_id)
  );

DROP POLICY IF EXISTS work_item_activity_insert ON public.work_item_activity;
CREATE POLICY work_item_activity_insert ON public.work_item_activity FOR INSERT
  WITH CHECK (
    (SELECT public.app_is_active())
    AND author_id = (SELECT auth.uid())
    AND edited_at IS NULL
    AND EXISTS (SELECT 1 FROM public.work_items w WHERE w.id = work_item_id)
  );

-- Only your own comments can be edited or deleted; events are immutable.
DROP POLICY IF EXISTS work_item_activity_update ON public.work_item_activity;
CREATE POLICY work_item_activity_update ON public.work_item_activity FOR UPDATE
  USING ((SELECT public.app_is_active()) AND kind = 'comment' AND author_id = (SELECT auth.uid()))
  WITH CHECK (kind = 'comment' AND author_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS work_item_activity_delete ON public.work_item_activity;
CREATE POLICY work_item_activity_delete ON public.work_item_activity FOR DELETE
  USING ((SELECT public.app_is_active()) AND kind = 'comment' AND author_id = (SELECT auth.uid()));
