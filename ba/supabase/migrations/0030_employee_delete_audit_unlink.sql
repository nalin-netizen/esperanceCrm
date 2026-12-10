-- ============================================================================
-- Esperance Operating System (EOS)
-- Migration 0030: Preserve Immutable Audit Rows & Clear Structural FKs on Employee Delete
-- ============================================================================

-- 1. Keep audit_log append-only & immutable while allowing eligible profile deletion:
--    actor_id remains stored as historical UUID (like entity_id), never modified or deleted.
ALTER TABLE public.audit_log
  DROP CONSTRAINT IF EXISTS audit_log_actor_id_fkey;

-- 2. Metadata creator/verifier FKs use ON DELETE SET NULL so structural metadata never blocks eligible deletion.
ALTER TABLE public.teams
  DROP CONSTRAINT IF EXISTS teams_created_by_fkey;
ALTER TABLE public.teams
  ADD CONSTRAINT teams_created_by_fkey
  FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.departments
  DROP CONSTRAINT IF EXISTS departments_created_by_fkey;
ALTER TABLE public.departments
  ADD CONSTRAINT departments_created_by_fkey
  FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.application_settings
  DROP CONSTRAINT IF EXISTS application_settings_updated_by_fkey;
ALTER TABLE public.application_settings
  ADD CONSTRAINT application_settings_updated_by_fkey
  FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.employee_private
  DROP CONSTRAINT IF EXISTS employee_private_bank_verified_by_fkey;
ALTER TABLE public.employee_private
  ADD CONSTRAINT employee_private_bank_verified_by_fkey
  FOREIGN KEY (bank_verified_by) REFERENCES public.profiles(id) ON DELETE SET NULL;
