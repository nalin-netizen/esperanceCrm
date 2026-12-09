-- ============================================================================
-- Esperance Operating System (EOS)
-- Migration 0022: HRMS Lifecycle, Onboarding, Document Vault & Leave Ledger
-- ============================================================================

-- 1. Departments Directory
CREATE TABLE IF NOT EXISTS public.departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  head_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id)
);

-- Seed standard Esperance departments cleanly (idempotent)
INSERT INTO public.departments (name, code, description)
VALUES
  ('Executive & Administration', 'EXEC', 'Leadership, administration, and governance'),
  ('Sales & Business Development', 'SALES', 'SDR, BDM, and Sales Executive revenue teams'),
  ('Client Operations & Delivery', 'OPS', 'Onboarding, service delivery, and account operations'),
  ('Human Resources', 'HR', 'Talent acquisition, people operations, compliance, and payroll')
ON CONFLICT (code) DO NOTHING;

-- 2. Extend Profiles with Employment Lifecycle Attributes (non-destructive)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS preferred_name TEXT,
  ADD COLUMN IF NOT EXISTS department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS employment_type TEXT NOT NULL DEFAULT 'permanent'
    CHECK (employment_type IN ('permanent', 'probation', 'contract', 'internship', 'consultant', 'part_time', 'temporary')),
  ADD COLUMN IF NOT EXISTS work_location_base TEXT DEFAULT 'Office',
  ADD COLUMN IF NOT EXISTS probation_start_date DATE,
  ADD COLUMN IF NOT EXISTS probation_end_date DATE,
  ADD COLUMN IF NOT EXISTS confirmation_date DATE,
  ADD COLUMN IF NOT EXISTS notice_period_days INTEGER NOT NULL DEFAULT 30 CHECK (notice_period_days >= 0 AND notice_period_days <= 365),
  ADD COLUMN IF NOT EXISTS avatar_file_id UUID REFERENCES public.files(id) ON DELETE SET NULL;

-- 3. Extend Confidential Employee Private Record (Aadhaar/PAN masked & conditional)
ALTER TABLE public.employee_private
  ADD COLUMN IF NOT EXISTS date_of_birth DATE,
  ADD COLUMN IF NOT EXISTS personal_email TEXT,
  ADD COLUMN IF NOT EXISTS alternate_phone TEXT,
  ADD COLUMN IF NOT EXISTS current_address TEXT,
  ADD COLUMN IF NOT EXISTS permanent_address TEXT,
  ADD COLUMN IF NOT EXISTS city TEXT,
  ADD COLUMN IF NOT EXISTS state TEXT,
  ADD COLUMN IF NOT EXISTS postal_code TEXT,
  ADD COLUMN IF NOT EXISTS country TEXT DEFAULT 'India',
  ADD COLUMN IF NOT EXISTS bank_branch TEXT,
  ADD COLUMN IF NOT EXISTS account_holder_name TEXT,
  ADD COLUMN IF NOT EXISTS bank_verified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS bank_verified_by UUID REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS bank_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS pan_verified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS uan_number TEXT,
  ADD COLUMN IF NOT EXISTS epf_number TEXT,
  ADD COLUMN IF NOT EXISTS esic_number TEXT,
  ADD COLUMN IF NOT EXISTS tax_regime TEXT DEFAULT 'new' CHECK (tax_regime IS NULL OR tax_regime IN ('new', 'old', 'exempt')),
  ADD COLUMN IF NOT EXISTS aadhaar_consent_confirmed BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS aadhaar_consent_at TIMESTAMPTZ;

-- 4. Recruitment Extensions (Job Openings, Candidates Stage History & Interview Outcomes)
ALTER TABLE public.job_openings
  ADD COLUMN IF NOT EXISTS designation TEXT,
  ADD COLUMN IF NOT EXISTS employment_type TEXT NOT NULL DEFAULT 'permanent'
    CHECK (employment_type IN ('permanent', 'probation', 'contract', 'internship', 'consultant', 'part_time', 'temporary')),
  ADD COLUMN IF NOT EXISTS required_experience TEXT,
  ADD COLUMN IF NOT EXISTS required_qualifications TEXT,
  ADD COLUMN IF NOT EXISTS salary_min_paise BIGINT CHECK (salary_min_paise IS NULL OR salary_min_paise >= 0),
  ADD COLUMN IF NOT EXISTS salary_max_paise BIGINT CHECK (salary_max_paise IS NULL OR salary_max_paise >= 0),
  ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  ADD COLUMN IF NOT EXISTS opening_date DATE DEFAULT CURRENT_DATE,
  ADD COLUMN IF NOT EXISTS closing_date DATE;

ALTER TABLE public.candidates
  ADD COLUMN IF NOT EXISTS current_organization TEXT,
  ADD COLUMN IF NOT EXISTS current_designation TEXT,
  ADD COLUMN IF NOT EXISTS experience_years NUMERIC(4, 1) CHECK (experience_years IS NULL OR experience_years >= 0),
  ADD COLUMN IF NOT EXISTS expected_ctc_paise BIGINT CHECK (expected_ctc_paise IS NULL OR expected_ctc_paise >= 0),
  ADD COLUMN IF NOT EXISTS notice_period_days INTEGER CHECK (notice_period_days IS NULL OR notice_period_days >= 0),
  ADD COLUMN IF NOT EXISTS skills TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS education_summary TEXT,
  ADD COLUMN IF NOT EXISTS assigned_recruiter_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS resume_file_id UUID REFERENCES public.files(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS pipeline_substage TEXT,
  ADD COLUMN IF NOT EXISTS converted_onboarding_id UUID;

CREATE TABLE IF NOT EXISTS public.candidate_stage_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  from_stage TEXT,
  to_stage TEXT NOT NULL,
  from_substage TEXT,
  to_substage TEXT,
  reason TEXT,
  changed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_candidate_stage_history ON public.candidate_stage_history(candidate_id, created_at DESC);

ALTER TABLE public.interviews
  ADD COLUMN IF NOT EXISTS location TEXT,
  ADD COLUMN IF NOT EXISTS meeting_link TEXT,
  ADD COLUMN IF NOT EXISTS evaluation_criteria JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS outcome TEXT NOT NULL DEFAULT 'pending' CHECK (outcome IN ('pending', 'pass', 'hold', 'reject')),
  ADD COLUMN IF NOT EXISTS planner_work_item_id UUID REFERENCES public.work_items(id) ON DELETE SET NULL;

-- 5. Multi-Step Employee Onboarding Wizard & Lifecycle Records
CREATE TABLE IF NOT EXISTS public.employee_onboarding (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID UNIQUE REFERENCES public.candidates(id) ON DELETE SET NULL,
  employee_id UUID UNIQUE REFERENCES public.profiles(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  work_email TEXT,
  personal_email TEXT,
  phone TEXT,
  target_role public.app_role NOT NULL DEFAULT 'sdr',
  department TEXT,
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  designation TEXT,
  employment_type TEXT NOT NULL DEFAULT 'permanent'
    CHECK (employment_type IN ('permanent', 'probation', 'contract', 'internship', 'consultant', 'part_time', 'temporary')),
  joining_date DATE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'information_pending', 'documents_pending', 'under_verification', 'approval_pending', 'ready_for_activation', 'completed', 'cancelled')
  ),
  current_step INTEGER NOT NULL DEFAULT 1 CHECK (current_step >= 1 AND current_step <= 9),
  completion_percent INTEGER NOT NULL DEFAULT 0 CHECK (completion_percent >= 0 AND completion_percent <= 100),
  draft_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  assigned_hr_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  activated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  activated_at TIMESTAMPTZ,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employee_onboarding_status ON public.employee_onboarding(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.employee_education (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  onboarding_id UUID REFERENCES public.employee_onboarding(id) ON DELETE CASCADE,
  qualification TEXT NOT NULL,
  degree TEXT NOT NULL,
  specialization TEXT,
  institution TEXT NOT NULL,
  board_university TEXT,
  start_year INTEGER CHECK (start_year IS NULL OR (start_year >= 1950 AND start_year <= 2100)),
  completion_year INTEGER CHECK (completion_year IS NULL OR (completion_year >= 1950 AND completion_year <= 2100)),
  grade TEXT,
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'verified', 'rejected')),
  certificate_file_id UUID REFERENCES public.files(id) ON DELETE SET NULL,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_education_owner CHECK (employee_id IS NOT NULL OR onboarding_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS public.employee_experience (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  onboarding_id UUID REFERENCES public.employee_onboarding(id) ON DELETE CASCADE,
  organization_name TEXT NOT NULL,
  designation TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE,
  responsibilities TEXT,
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'verified', 'rejected')),
  experience_letter_file_id UUID REFERENCES public.files(id) ON DELETE SET NULL,
  relieving_letter_file_id UUID REFERENCES public.files(id) ON DELETE SET NULL,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_experience_owner CHECK (employee_id IS NOT NULL OR onboarding_id IS NOT NULL),
  CONSTRAINT chk_experience_dates CHECK (end_date IS NULL OR end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS public.employee_certifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  onboarding_id UUID REFERENCES public.employee_onboarding(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'skill' CHECK (kind IN ('skill', 'certification', 'language', 'training')),
  name TEXT NOT NULL,
  issuer TEXT,
  credential_id TEXT,
  proficiency TEXT,
  issued_date DATE,
  expiry_date DATE,
  certificate_file_id UUID REFERENCES public.files(id) ON DELETE SET NULL,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_cert_owner CHECK (employee_id IS NOT NULL OR onboarding_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS public.employee_profile_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  request_type TEXT NOT NULL DEFAULT 'personal_details' CHECK (request_type IN ('personal_details', 'contact', 'emergency_contact', 'bank_update', 'other')),
  requested_changes JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  reviewed_by UUID REFERENCES public.profiles(id),
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6. Configurable HR Document Categories & Versioning
CREATE TABLE IF NOT EXISTS public.hr_document_categories (
  code TEXT PRIMARY KEY,
  category_group TEXT NOT NULL CHECK (category_group IN ('identity', 'education', 'previous_employment', 'employment', 'banking_statutory', 'exit')),
  name TEXT NOT NULL,
  description TEXT,
  is_mandatory BOOLEAN NOT NULL DEFAULT false,
  is_confidential BOOLEAN NOT NULL DEFAULT false,
  applicable_employment_types TEXT[] NOT NULL DEFAULT '{permanent,probation,contract,internship,consultant,part_time,temporary}',
  retention_years INTEGER NOT NULL DEFAULT 7,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.hr_document_categories (code, category_group, name, is_mandatory, is_confidential, applicable_employment_types, retention_years)
VALUES
  ('identity_proof', 'identity', 'Approved Identity Proof (Masked ID / Passport / Voter ID / DL)', true, true, '{permanent,probation,contract,internship,consultant,part_time,temporary}', 8),
  ('pan', 'banking_statutory', 'PAN Card Copy', true, true, '{permanent,probation,contract,consultant}', 8),
  ('photograph', 'identity', 'Employee Photograph', true, false, '{permanent,probation,contract,internship,consultant,part_time,temporary}', 5),
  ('address_proof', 'identity', 'Current Address Proof', false, true, '{permanent,probation,contract}', 5),
  ('degree_certificate', 'education', 'Degree / Diploma Certificate', false, false, '{permanent,probation,internship}', 8),
  ('experience_letter', 'previous_employment', 'Previous Experience / Relieving Letter', false, false, '{permanent,probation,contract}', 8),
  ('offer_letter', 'employment', 'Signed Offer Letter', true, false, '{permanent,probation,contract,internship}', 8),
  ('appointment_letter', 'employment', 'Appointment Letter', false, false, '{permanent,probation}', 8),
  ('employment_contract', 'employment', 'Employment / Consultant Agreement & NDA', true, true, '{permanent,probation,contract,internship,consultant,part_time,temporary}', 10),
  ('cancelled_cheque', 'banking_statutory', 'Cancelled Cheque / Bank Account Proof', true, true, '{permanent,probation,contract,internship,consultant,part_time,temporary}', 8),
  ('tax_declaration', 'banking_statutory', 'Investment / Tax Declaration', false, true, '{permanent,probation}', 8),
  ('relieving_letter', 'exit', 'Exit Relieving / Experience Letter', false, false, '{permanent,probation,contract}', 10),
  ('other', 'employment', 'Other HR Document', false, false, '{permanent,probation,contract,internship,consultant,part_time,temporary}', 7)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE public.employee_documents
  ADD COLUMN IF NOT EXISTS category_code TEXT REFERENCES public.hr_document_categories(code) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS onboarding_id UUID REFERENCES public.employee_onboarding(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS file_id UUID REFERENCES public.files(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS mime_type TEXT,
  ADD COLUMN IF NOT EXISTS issue_date DATE,
  ADD COLUMN IF NOT EXISTS version_number INTEGER NOT NULL DEFAULT 1 CHECK (version_number >= 1),
  ADD COLUMN IF NOT EXISTS parent_document_id UUID REFERENCES public.employee_documents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_current_version BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS replacement_required BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_confidential BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS retention_until DATE;

CREATE INDEX IF NOT EXISTS idx_employee_docs_current ON public.employee_documents(employee_id, is_current_version, verification_status) WHERE archived_at IS NULL;

-- 7. Leave Types, Balances Ledger & Compensatory Off
CREATE TABLE IF NOT EXISTS public.leave_types (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  is_paid BOOLEAN NOT NULL DEFAULT true,
  annual_quota_days NUMERIC(5, 1) NOT NULL DEFAULT 0 CHECK (annual_quota_days >= 0),
  monthly_accrual_days NUMERIC(4, 2) NOT NULL DEFAULT 0 CHECK (monthly_accrual_days >= 0),
  max_carry_forward_days NUMERIC(5, 1) NOT NULL DEFAULT 0 CHECK (max_carry_forward_days >= 0),
  allow_half_day BOOLEAN NOT NULL DEFAULT true,
  requires_document BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.leave_types (code, name, is_paid, annual_quota_days, monthly_accrual_days, max_carry_forward_days, allow_half_day, description)
VALUES
  ('casual', 'Casual Leave', true, 12.0, 1.0, 0.0, true, 'Short-notice personal or casual absence'),
  ('sick', 'Sick Leave', true, 8.0, 0.67, 0.0, true, 'Medical or health recovery leave'),
  ('earned', 'Earned / Privilege Leave', true, 15.0, 1.25, 15.0, false, 'Planned annual vacation / privilege leave'),
  ('unpaid', 'Leave Without Pay (LOP)', false, 0.0, 0.0, 0.0, true, 'Unpaid approved leave deducted in payroll'),
  ('optional_holiday', 'Optional / Restricted Holiday', true, 2.0, 0.0, 0.0, false, 'Optional regional or festival holiday'),
  ('compensatory', 'Compensatory Off', true, 0.0, 0.0, 5.0, true, 'Earned against approved holiday/weekend work')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.leave_balances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  leave_type TEXT NOT NULL REFERENCES public.leave_types(code) ON DELETE RESTRICT,
  year INTEGER NOT NULL CHECK (year >= 2020 AND year <= 2100),
  opening_balance NUMERIC(5, 1) NOT NULL DEFAULT 0,
  accrued_days NUMERIC(5, 1) NOT NULL DEFAULT 0,
  used_days NUMERIC(5, 1) NOT NULL DEFAULT 0,
  pending_days NUMERIC(5, 1) NOT NULL DEFAULT 0,
  adjusted_days NUMERIC(5, 1) NOT NULL DEFAULT 0,
  carry_forwarded_days NUMERIC(5, 1) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, leave_type, year)
);

CREATE TABLE IF NOT EXISTS public.leave_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  leave_type TEXT NOT NULL REFERENCES public.leave_types(code) ON DELETE RESTRICT,
  year INTEGER NOT NULL CHECK (year >= 2020 AND year <= 2100),
  transaction_type TEXT NOT NULL CHECK (transaction_type IN ('opening', 'accrual', 'debit', 'reversal', 'adjustment', 'carry_forward', 'comp_off_credit', 'encashment')),
  days_delta NUMERIC(5, 1) NOT NULL,
  balance_after NUMERIC(5, 1) NOT NULL,
  leave_request_id UUID REFERENCES public.leave_requests(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_leave_transactions_user ON public.leave_transactions(user_id, year, created_at DESC);

CREATE TABLE IF NOT EXISTS public.comp_off_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  worked_date DATE NOT NULL,
  hours_worked NUMERIC(4, 1) NOT NULL DEFAULT 8.0 CHECK (hours_worked > 0 AND hours_worked <= 24),
  days_requested NUMERIC(3, 1) NOT NULL DEFAULT 1.0 CHECK (days_requested IN (0.5, 1.0)),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  reviewed_by UUID REFERENCES public.profiles(id),
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Updated_at Triggers
DO $$
DECLARE tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'departments', 'employee_onboarding', 'employee_education', 'employee_experience',
    'employee_certifications', 'employee_profile_requests', 'hr_document_categories',
    'leave_types', 'leave_balances', 'comp_off_requests'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_updated_at ON public.%I;', tbl, tbl);
    EXECUTE format('CREATE TRIGGER trg_%s_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();', tbl, tbl);
  END LOOP;
END $$;

-- RLS Enablement (InitPlan style)
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.candidate_stage_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_onboarding ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_education ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_experience ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_certifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_profile_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hr_document_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comp_off_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS departments_select ON public.departments;
CREATE POLICY departments_select ON public.departments FOR SELECT
  USING ((select public.app_is_active()));

DROP POLICY IF EXISTS departments_write ON public.departments;
CREATE POLICY departments_write ON public.departments FOR ALL
  USING ((select public.app_is_active()) AND ((select public.app_role()) = 'admin' OR (select public.app_role()) = 'hr'))
  WITH CHECK ((select public.app_is_active()) AND ((select public.app_role()) = 'admin' OR (select public.app_role()) = 'hr'));

DROP POLICY IF EXISTS candidate_stage_history_select ON public.candidate_stage_history;
CREATE POLICY candidate_stage_history_select ON public.candidate_stage_history FOR SELECT
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS candidate_stage_history_write ON public.candidate_stage_history;
CREATE POLICY candidate_stage_history_write ON public.candidate_stage_history FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS employee_onboarding_select ON public.employee_onboarding;
CREATE POLICY employee_onboarding_select ON public.employee_onboarding FOR SELECT
  USING ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())));

DROP POLICY IF EXISTS employee_onboarding_write ON public.employee_onboarding;
CREATE POLICY employee_onboarding_write ON public.employee_onboarding FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS employee_education_all ON public.employee_education;
CREATE POLICY employee_education_all ON public.employee_education FOR ALL
  USING ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())))
  WITH CHECK ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())));

DROP POLICY IF EXISTS employee_experience_all ON public.employee_experience;
CREATE POLICY employee_experience_all ON public.employee_experience FOR ALL
  USING ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())))
  WITH CHECK ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())));

DROP POLICY IF EXISTS employee_certifications_all ON public.employee_certifications;
CREATE POLICY employee_certifications_all ON public.employee_certifications FOR ALL
  USING ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())))
  WITH CHECK ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())));

DROP POLICY IF EXISTS employee_profile_requests_select ON public.employee_profile_requests;
CREATE POLICY employee_profile_requests_select ON public.employee_profile_requests FOR SELECT
  USING ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())));

DROP POLICY IF EXISTS employee_profile_requests_insert ON public.employee_profile_requests;
CREATE POLICY employee_profile_requests_insert ON public.employee_profile_requests FOR INSERT
  WITH CHECK ((select public.app_is_active()) AND employee_id = (select auth.uid()));

DROP POLICY IF EXISTS employee_profile_requests_update ON public.employee_profile_requests;
CREATE POLICY employee_profile_requests_update ON public.employee_profile_requests FOR UPDATE
  USING ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())));

DROP POLICY IF EXISTS hr_doc_categories_select ON public.hr_document_categories;
CREATE POLICY hr_doc_categories_select ON public.hr_document_categories FOR SELECT
  USING ((select public.app_is_active()));

DROP POLICY IF EXISTS hr_doc_categories_write ON public.hr_document_categories;
CREATE POLICY hr_doc_categories_write ON public.hr_document_categories FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS leave_types_select ON public.leave_types;
CREATE POLICY leave_types_select ON public.leave_types FOR SELECT
  USING ((select public.app_is_active()));

DROP POLICY IF EXISTS leave_types_write ON public.leave_types;
CREATE POLICY leave_types_write ON public.leave_types FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS leave_balances_select ON public.leave_balances;
CREATE POLICY leave_balances_select ON public.leave_balances FOR SELECT
  USING (
    (select public.app_is_active()) AND (
      user_id = (select auth.uid())
      OR (select public.app_role()) IN ('admin', 'hr', 'ops_manager')
      OR ((select public.app_role()) = 'manager' AND public.is_my_report(user_id))
    )
  );

DROP POLICY IF EXISTS leave_balances_write ON public.leave_balances;
CREATE POLICY leave_balances_write ON public.leave_balances FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS leave_transactions_select ON public.leave_transactions;
CREATE POLICY leave_transactions_select ON public.leave_transactions FOR SELECT
  USING (
    (select public.app_is_active()) AND (
      user_id = (select auth.uid())
      OR (select public.app_role()) IN ('admin', 'hr')
    )
  );

DROP POLICY IF EXISTS leave_transactions_insert ON public.leave_transactions;
CREATE POLICY leave_transactions_insert ON public.leave_transactions FOR INSERT
  WITH CHECK ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR user_id = (select auth.uid())));

DROP POLICY IF EXISTS comp_off_requests_select ON public.comp_off_requests;
CREATE POLICY comp_off_requests_select ON public.comp_off_requests FOR SELECT
  USING (
    (select public.app_is_active()) AND (
      user_id = (select auth.uid())
      OR (select public.app_role()) IN ('admin', 'hr', 'ops_manager')
      OR ((select public.app_role()) = 'manager' AND public.is_my_report(user_id))
    )
  );

DROP POLICY IF EXISTS comp_off_requests_insert ON public.comp_off_requests;
CREATE POLICY comp_off_requests_insert ON public.comp_off_requests FOR INSERT
  WITH CHECK ((select public.app_is_active()) AND user_id = (select auth.uid()));

DROP POLICY IF EXISTS comp_off_requests_update ON public.comp_off_requests;
CREATE POLICY comp_off_requests_update ON public.comp_off_requests FOR UPDATE
  USING (
    (select public.app_is_active()) AND (
      user_id = (select auth.uid())
      OR (select public.app_role()) IN ('admin', 'hr', 'ops_manager')
      OR ((select public.app_role()) = 'manager' AND public.is_my_report(user_id))
    )
  );
