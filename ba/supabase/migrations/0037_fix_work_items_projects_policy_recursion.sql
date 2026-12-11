-- 0037 — Fix infinite RLS recursion between work_items and projects (2026-12-11)
--
-- 0033 made the two read policies depend on each other:
--   work_items_select  -> EXISTS (SELECT ... FROM projects ...)
--   projects_select    -> EXISTS (SELECT ... FROM work_items ...)
-- Postgres rejects every read of either table with 42P17 "infinite recursion
-- detected in policy for relation work_items", so My Work, Board, Planner and
-- Projects failed for every role.
--
-- The cross-table checks move into two SECURITY DEFINER helpers that read the
-- other table without RLS. Who can see what is unchanged.

CREATE OR REPLACE FUNCTION public.app_manages_project(p_project_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.projects p
    WHERE p.id = p_project_id
      AND p.archived_at IS NULL
      AND (p.manager_id = auth.uid() OR public.app_role() IN ('admin', 'ops_manager'))
  );
$$;

CREATE OR REPLACE FUNCTION public.app_has_project_work(p_project_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.work_items w
    WHERE w.project_id = p_project_id
      AND w.owner_id = auth.uid()
      AND w.archived_at IS NULL
  );
$$;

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
          OR (project_id IS NOT NULL AND public.app_manages_project(project_id))
        )
      )
    )
  );

DROP POLICY IF EXISTS projects_select ON public.projects;
CREATE POLICY projects_select ON public.projects FOR SELECT
  USING (
    public.app_is_active() AND (
      public.app_role() IN ('admin', 'ops_manager')
      OR manager_id = auth.uid()
      OR created_by = auth.uid()
      OR (public.app_role() = 'manager' AND team_id IS NOT NULL AND team_id = public.app_team_id())
      OR public.can_access_client(client_id)
      OR public.app_has_project_work(id)
    )
  );
