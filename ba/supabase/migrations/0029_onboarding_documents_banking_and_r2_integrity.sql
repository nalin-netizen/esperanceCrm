-- ============================================================================
-- Esperance Operating System (EOS V1.1)
-- Migration 0029: Onboarding Documents, Dedicated Banking Table, Encrypted
--                 Identifiers, Work Locations & Document Category Completeness
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Allow Employee Documents During Onboarding Drafts + Expand Categories
-- ----------------------------------------------------------------------------

ALTER TABLE public.employee_documents
  ALTER COLUMN employee_id DROP NOT NULL;

ALTER TABLE public.employee_documents
  DROP CONSTRAINT IF EXISTS chk_employee_documents_owner;
ALTER TABLE public.employee_documents
  ADD CONSTRAINT chk_employee_documents_owner CHECK (employee_id IS NOT NULL OR onboarding_id IS NOT NULL);

INSERT INTO public.hr_document_categories (code, category_group, name, is_mandatory, is_confidential, applicable_employment_types, retention_years)
VALUES
  ('resume', 'previous_employment', 'Resume / Curriculum Vitae', false, false, '{permanent,probation,contract,internship,consultant,part_time,temporary}', 5),
  ('bank_proof', 'banking_statutory', 'Bank Account Proof / Passbook / Statement', true, true, '{permanent,probation,contract,internship,consultant,part_time,temporary}', 8),
  ('employee_id_card', 'employment', 'Employee ID Card (CR80)', false, false, '{permanent,probation,contract,internship,consultant,part_time,temporary}', 5),
  ('salary_annexure', 'banking_statutory', 'Salary Annexure / Compensation Letter', false, true, '{permanent,probation,contract}', 8)
ON CONFLICT (code) DO NOTHING;

-- Update RLS policies on employee_documents so Admin/HR can manage onboarding draft docs
DROP POLICY IF EXISTS employee_documents_select ON public.employee_documents;
CREATE POLICY employee_documents_select ON public.employee_documents FOR SELECT
  USING (
    (select public.app_is_active()) AND (
      (select public.app_role()) IN ('admin', 'hr')
      OR employee_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS employee_documents_write ON public.employee_documents;
CREATE POLICY employee_documents_write ON public.employee_documents FOR ALL
  USING (
    (select public.app_is_active()) AND (
      (select public.app_role()) IN ('admin', 'hr')
      OR employee_id = (select auth.uid())
    )
  )
  WITH CHECK (
    (select public.app_is_active()) AND (
      (select public.app_role()) IN ('admin', 'hr')
      OR employee_id = (select auth.uid())
    )
  );

-- ----------------------------------------------------------------------------
-- 2. Encrypted Sensitive Identifiers & Dedicated Restricted Banking Table
-- ----------------------------------------------------------------------------

ALTER TABLE public.employee_private
  ADD COLUMN IF NOT EXISTS pan_encrypted TEXT;

CREATE TABLE IF NOT EXISTS public.employee_bank_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  onboarding_id UUID REFERENCES public.employee_onboarding(id) ON DELETE CASCADE,
  account_holder_name TEXT NOT NULL,
  bank_name TEXT NOT NULL,
  branch_name TEXT,
  account_type TEXT NOT NULL DEFAULT 'savings'
    CHECK (account_type IN ('savings', 'current', 'salary', 'other')),
  account_number_last4 TEXT NOT NULL CHECK (account_number_last4 ~ '^\d{4}$'),
  account_number_encrypted TEXT NOT NULL,
  ifsc_code TEXT NOT NULL CHECK (ifsc_code ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  effective_date DATE NOT NULL DEFAULT CURRENT_DATE,
  is_primary BOOLEAN NOT NULL DEFAULT true,
  is_active BOOLEAN NOT NULL DEFAULT true,
  verification_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending', 'verified', 'rejected')),
  proof_file_id UUID REFERENCES public.files(id) ON DELETE SET NULL,
  proof_document_id UUID REFERENCES public.employee_documents(id) ON DELETE SET NULL,
  verified_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  rejection_reason TEXT,
  deactivated_at TIMESTAMPTZ,
  deactivated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  deactivation_reason TEXT,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_employee_bank_owner CHECK (employee_id IS NOT NULL OR onboarding_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_emp_bank_employee ON public.employee_bank_accounts(employee_id, is_active);
CREATE INDEX IF NOT EXISTS idx_emp_bank_onboarding ON public.employee_bank_accounts(onboarding_id) WHERE onboarding_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_emp_bank_primary_active
  ON public.employee_bank_accounts(employee_id)
  WHERE employee_id IS NOT NULL AND is_primary = true AND is_active = true;
CREATE UNIQUE INDEX IF NOT EXISTS uq_ob_bank_primary_active
  ON public.employee_bank_accounts(onboarding_id)
  WHERE onboarding_id IS NOT NULL AND employee_id IS NULL AND is_primary = true AND is_active = true;

DROP TRIGGER IF EXISTS trg_employee_bank_accounts_updated_at ON public.employee_bank_accounts;
CREATE TRIGGER trg_employee_bank_accounts_updated_at
  BEFORE UPDATE ON public.employee_bank_accounts
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

ALTER TABLE public.employee_bank_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS employee_bank_accounts_select ON public.employee_bank_accounts;
CREATE POLICY employee_bank_accounts_select ON public.employee_bank_accounts FOR SELECT
  USING (
    (select public.app_is_active()) AND (
      (select public.app_role()) IN ('admin', 'hr')
      OR employee_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS employee_bank_accounts_write ON public.employee_bank_accounts;
CREATE POLICY employee_bank_accounts_write ON public.employee_bank_accounts FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

-- ----------------------------------------------------------------------------
-- 3. Work Locations & Schedule Linkage on Profiles & Onboarding
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.work_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL UNIQUE,
  city TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_work_locations_updated_at ON public.work_locations;
CREATE TRIGGER trg_work_locations_updated_at
  BEFORE UPDATE ON public.work_locations
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

ALTER TABLE public.work_locations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS work_locations_select ON public.work_locations;
CREATE POLICY work_locations_select ON public.work_locations FOR SELECT
  USING ((select public.app_is_active()));

DROP POLICY IF EXISTS work_locations_write ON public.work_locations;
CREATE POLICY work_locations_write ON public.work_locations FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

INSERT INTO public.work_locations (name, code, city)
VALUES
  ('Hyderabad HQ', 'HYD-HQ', 'Hyderabad'),
  ('Hybrid', 'HYB', 'Hyderabad'),
  ('Remote / Work From Home', 'REMOTE', NULL),
  ('Client On-Site', 'ONSITE', NULL)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS work_schedule_id UUID REFERENCES public.work_schedules(id) ON DELETE SET NULL;

ALTER TABLE public.employee_onboarding
  ADD COLUMN IF NOT EXISTS work_location_base TEXT DEFAULT 'Hyderabad HQ',
  ADD COLUMN IF NOT EXISTS work_schedule_id UUID REFERENCES public.work_schedules(id) ON DELETE SET NULL;
