-- ============================================================================
-- Esperance Operating System (EOS)
-- Migration 0025: Allow authorized Admin & HR roles to insert hr_confidential
--                 file metadata on behalf of target employees (ID cards,
--                 payslips, HR letters, F&F statements, employee avatars).
-- ============================================================================

DROP POLICY IF EXISTS files_insert ON public.files;
CREATE POLICY files_insert ON public.files FOR INSERT
  WITH CHECK (
    (select public.app_is_active()) AND (
      owner_id = (select auth.uid())
      OR (
        bucket_scope = 'hr_confidential'
        AND (select public.app_role()) IN ('admin', 'hr')
      )
    )
  );
