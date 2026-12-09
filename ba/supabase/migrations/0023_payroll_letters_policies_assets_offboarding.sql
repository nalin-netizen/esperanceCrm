-- ============================================================================
-- Esperance Operating System (EOS)
-- Migration 0023: Payroll Engine, Payslips, HR Letters, Policies, Assets,
--                 Appraisals, Offboarding & Granular HRMS Permissions
-- ============================================================================

-- 1. Payroll: Salary Components, Structures, Compensation History & Statutory Config
CREATE TABLE IF NOT EXISTS public.salary_components (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  component_type TEXT NOT NULL CHECK (component_type IN ('earning', 'deduction', 'employer_contribution', 'reimbursement')),
  calculation_mode TEXT NOT NULL DEFAULT 'fixed' CHECK (calculation_mode IN ('fixed', 'percent_of_ctc', 'percent_of_basic', 'custom')),
  default_value NUMERIC(12, 2) NOT NULL DEFAULT 0,
  is_taxable BOOLEAN NOT NULL DEFAULT true,
  is_statutory BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  display_order INTEGER NOT NULL DEFAULT 10,
  description TEXT,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.salary_components (code, name, component_type, calculation_mode, default_value, is_taxable, is_statutory, display_order, description)
VALUES
  ('BASIC', 'Basic Pay', 'earning', 'percent_of_ctc', 40.0, true, false, 1, 'Core fixed salary component'),
  ('HRA', 'House Rent Allowance (HRA)', 'earning', 'percent_of_basic', 50.0, true, false, 2, 'Housing allowance configurable as percentage of Basic'),
  ('CONVEYANCE', 'Conveyance / Transport Allowance', 'earning', 'fixed', 1600.0, true, false, 3, 'Monthly transport/commute allowance'),
  ('SPECIAL', 'Special Allowance', 'earning', 'custom', 0.0, true, false, 4, 'Balancing allowance to match monthly CTC allocation'),
  ('BONUS', 'Performance / Variable Bonus', 'earning', 'fixed', 0.0, true, false, 5, 'Approved bonus or incentive payout'),
  ('REIMBURSEMENT', 'Approved Reimbursements', 'reimbursement', 'fixed', 0.0, false, false, 6, 'Approved expense reimbursement payout'),
  ('LOP_DED', 'Loss of Pay (Unpaid Leave / Absence)', 'deduction', 'custom', 0.0, false, false, 10, 'Pro-rata deduction for unpaid leave days'),
  ('EPF_EMP', 'Employee Provident Fund (EPF)', 'deduction', 'custom', 0.0, false, true, 11, 'Configured under Statutory Payroll Rules before enabling'),
  ('ESIC_EMP', 'Employee ESIC Contribution', 'deduction', 'custom', 0.0, false, true, 12, 'Configured under Statutory Payroll Rules before enabling'),
  ('PROF_TAX', 'Professional Tax (PT)', 'deduction', 'custom', 0.0, false, true, 13, 'State-specific Professional Tax slab configured by Admin'),
  ('TDS', 'TDS / Income Tax Withholding', 'deduction', 'custom', 0.0, false, true, 14, 'Authorized tax deduction entered/configured per employee'),
  ('OTHER_DED', 'Other Authorized Deduction', 'deduction', 'fixed', 0.0, false, false, 15, 'Approved recovery or advance repayment')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.salary_structures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  applicable_employment_types TEXT[] NOT NULL DEFAULT '{permanent,probation}',
  components JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.salary_structures (code, name, description, applicable_employment_types, components)
VALUES (
  'STD-INDIA-CTC',
  'Standard Full-Time India CTC Structure',
  'Configurable CTC breakup template (Basic + HRA + Special Allowance). Review statutory rules before running payroll.',
  '{permanent,probation}',
  '[
    {"code":"BASIC","name":"Basic Pay","type":"earning","mode":"percent_of_ctc","value":40},
    {"code":"HRA","name":"House Rent Allowance","type":"earning","mode":"percent_of_basic","value":50},
    {"code":"SPECIAL","name":"Special Allowance","type":"earning","mode":"balancing","value":0}
  ]'::jsonb
)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.employee_compensation (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  structure_id UUID REFERENCES public.salary_structures(id) ON DELETE SET NULL,
  annual_ctc_paise BIGINT NOT NULL CHECK (annual_ctc_paise >= 0),
  monthly_gross_paise BIGINT NOT NULL CHECK (monthly_gross_paise >= 0),
  components_breakdown JSONB NOT NULL DEFAULT '[]'::jsonb,
  effective_from DATE NOT NULL,
  effective_to DATE,
  is_active BOOLEAN NOT NULL DEFAULT true,
  revision_reason TEXT,
  approved_by UUID REFERENCES public.profiles(id),
  approved_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employee_comp_active ON public.employee_compensation(employee_id, is_active, effective_from DESC);

CREATE TABLE IF NOT EXISTS public.payroll_statutory_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_enabled BOOLEAN NOT NULL DEFAULT false,
  is_configured_by_admin BOOLEAN NOT NULL DEFAULT false,
  legal_disclaimer TEXT NOT NULL,
  effective_from DATE,
  updated_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.payroll_statutory_rules (rule_code, name, config, is_enabled, is_configured_by_admin, legal_disclaimer)
VALUES
  (
    'EPF',
    'Provident Fund (EPF)',
    '{"employee_pct":0,"employer_pct":0,"wage_ceiling_paise":1500000,"note":"Disabled until Admin configures company PF applicability and rates"}'::jsonb,
    false,
    false,
    'Statutory rates are NOT auto-enabled by EOS. Authorized Admin/Finance must configure applicable company PF registration, wage ceilings, and contribution percentages.'
  ),
  (
    'ESIC',
    'ESIC Contribution',
    '{"employee_pct":0,"employer_pct":0,"gross_ceiling_paise":2100000,"note":"Disabled until Admin configures company ESIC applicability"}'::jsonb,
    false,
    false,
    'ESIC applicability depends on establishment eligibility and gross wage ceiling. Configure with verified payroll advisor inputs before enabling.'
  ),
  (
    'PT',
    'Professional Tax (State Slab)',
    '{"state":"Unconfigured","monthly_fixed_paise":0,"note":"Disabled until Admin enters state Professional Tax slab"}'::jsonb,
    false,
    false,
    'Professional Tax varies by Indian state. Enter applicable state slabs before enabling automatic PT deduction.'
  ),
  (
    'TDS',
    'TDS / Income Tax Deduction',
    '{"mode":"manual_override","note":"Enter verified monthly TDS withholding per employee payroll adjustment until statutory filings are configured"}'::jsonb,
    false,
    false,
    'EOS does not fabricate statutory income tax calculations without approved tax declarations and regime configuration.'
  )
ON CONFLICT (rule_code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.payroll_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_code TEXT NOT NULL UNIQUE,
  year INTEGER NOT NULL CHECK (year >= 2020 AND year <= 2100),
  month INTEGER NOT NULL CHECK (month >= 1 AND month <= 12),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  working_days INTEGER NOT NULL DEFAULT 22 CHECK (working_days >= 1 AND working_days <= 31),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'attendance_locked', 'calculated', 'pending_approval', 'approved', 'locked', 'paid', 'published')
  ),
  attendance_locked_by UUID REFERENCES public.profiles(id),
  attendance_locked_at TIMESTAMPTZ,
  calculated_by UUID REFERENCES public.profiles(id),
  calculated_at TIMESTAMPTZ,
  approved_by UUID REFERENCES public.profiles(id),
  approved_at TIMESTAMPTZ,
  locked_by UUID REFERENCES public.profiles(id),
  locked_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  published_by UUID REFERENCES public.profiles(id),
  published_at TIMESTAMPTZ,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (year, month)
);

CREATE TABLE IF NOT EXISTS public.payroll_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payroll_period_id UUID NOT NULL REFERENCES public.payroll_periods(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  compensation_id UUID REFERENCES public.employee_compensation(id) ON DELETE SET NULL,
  calendar_days INTEGER NOT NULL DEFAULT 30,
  payable_days NUMERIC(5, 1) NOT NULL DEFAULT 0,
  present_days NUMERIC(5, 1) NOT NULL DEFAULT 0,
  paid_leave_days NUMERIC(5, 1) NOT NULL DEFAULT 0,
  lop_days NUMERIC(5, 1) NOT NULL DEFAULT 0,
  overtime_minutes INTEGER NOT NULL DEFAULT 0,
  earnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  deductions JSONB NOT NULL DEFAULT '[]'::jsonb,
  employer_contributions JSONB NOT NULL DEFAULT '[]'::jsonb,
  reimbursements_paise BIGINT NOT NULL DEFAULT 0,
  arrears_paise BIGINT NOT NULL DEFAULT 0,
  bonus_paise BIGINT NOT NULL DEFAULT 0,
  other_deductions_paise BIGINT NOT NULL DEFAULT 0,
  tds_paise BIGINT NOT NULL DEFAULT 0,
  lop_deduction_paise BIGINT NOT NULL DEFAULT 0,
  gross_earnings_paise BIGINT NOT NULL DEFAULT 0,
  total_deductions_paise BIGINT NOT NULL DEFAULT 0,
  net_pay_paise BIGINT NOT NULL DEFAULT 0,
  is_held BOOLEAN NOT NULL DEFAULT false,
  hold_reason TEXT,
  calculation_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (payroll_period_id, employee_id)
);

CREATE INDEX IF NOT EXISTS idx_payroll_items_emp ON public.payroll_items(employee_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.reimbursement_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('travel', 'meals', 'client_meeting', 'internet_phone', 'equipment', 'medical', 'other')),
  expense_date DATE NOT NULL,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  description TEXT NOT NULL,
  receipt_file_id UUID REFERENCES public.files(id) ON DELETE SET NULL,
  receipt_r2_key TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'paid', 'cancelled')),
  reviewed_by UUID REFERENCES public.profiles(id),
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT,
  payroll_item_id UUID REFERENCES public.payroll_items(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reimbursements_emp ON public.reimbursement_claims(employee_id, status, expense_date DESC);

CREATE TABLE IF NOT EXISTS public.payslips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payslip_number TEXT NOT NULL UNIQUE,
  payroll_item_id UUID NOT NULL UNIQUE REFERENCES public.payroll_items(id) ON DELETE CASCADE,
  payroll_period_id UUID NOT NULL REFERENCES public.payroll_periods(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  period_code TEXT NOT NULL,
  r2_file_key TEXT NOT NULL,
  file_id UUID REFERENCES public.files(id) ON DELETE SET NULL,
  snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  published_by UUID REFERENCES public.profiles(id),
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payslips_emp ON public.payslips(employee_id, period_code DESC);

-- Prevent modification of payroll_items after period is locked/paid/published
CREATE OR REPLACE FUNCTION public.tg_prevent_locked_payroll_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_status TEXT;
BEGIN
  SELECT status INTO v_status FROM public.payroll_periods WHERE id = COALESCE(NEW.payroll_period_id, OLD.payroll_period_id);
  IF v_status IN ('locked', 'paid', 'published') THEN
    RAISE EXCEPTION 'Cannot modify payroll items after payroll period is %', v_status;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_payroll_items_lock ON public.payroll_items;
CREATE TRIGGER trg_payroll_items_lock
  BEFORE UPDATE OR DELETE ON public.payroll_items
  FOR EACH ROW EXECUTE FUNCTION public.tg_prevent_locked_payroll_mutation();

-- 2. HR Letter Templates & Generated HR Letters
CREATE TABLE IF NOT EXISTS public.hr_letter_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  letter_type TEXT NOT NULL CHECK (
    letter_type IN ('offer_letter', 'appointment_letter', 'probation_confirmation', 'increment_letter', 'promotion_letter', 'warning_letter', 'pip_letter', 'experience_letter', 'relieving_letter', 'fnf_settlement', 'custom')
  ),
  title TEXT NOT NULL,
  subject_template TEXT NOT NULL,
  body_template TEXT NOT NULL,
  variables TEXT[] NOT NULL DEFAULT '{}',
  requires_acknowledgement BOOLEAN NOT NULL DEFAULT true,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.hr_letter_templates (code, letter_type, title, subject_template, body_template, variables, requires_acknowledgement)
VALUES
  (
    'OFFER-STD',
    'offer_letter',
    'Offer of Employment',
    'Offer of Employment at {{company_name}} — {{designation}}',
    E'Dear {{employee_name}},\n\nWe are pleased to offer you the position of {{designation}} in the {{department}} department at {{company_name}}, reporting to {{reporting_manager}}.\n\nYour proposed joining date is {{joining_date}} and your annual compensation (CTC) is {{ctc_inr}}.\n\nPlease review and acknowledge this offer letter to confirm your acceptance.\n\nWarm regards,\nHuman Resources\n{{company_name}}',
    '{employee_name,company_name,designation,department,reporting_manager,joining_date,ctc_inr}',
    true
  ),
  (
    'APPOINTMENT-STD',
    'appointment_letter',
    'Letter of Appointment',
    'Letter of Appointment — {{employee_code}}',
    E'Dear {{employee_name}},\n\nPursuant to your acceptance of our offer, you are appointed as {{designation}} (Employee ID: {{employee_code}}) with {{company_name}} effective {{joining_date}}.\n\nYou will be on an initial probation period until {{probation_end_date}}, subject to company policies, confidentiality obligations, and notice period of {{notice_period_days}} days.\n\nSincerely,\nHuman Resources\n{{company_name}}',
    '{employee_name,employee_code,company_name,designation,joining_date,probation_end_date,notice_period_days}',
    true
  ),
  (
    'CONFIRMATION-STD',
    'probation_confirmation',
    'Probation Confirmation Letter',
    'Confirmation of Employment — {{employee_code}}',
    E'Dear {{employee_name}},\n\nFollowing successful completion of your probation review, {{company_name}} is pleased to confirm your permanent employment as {{designation}} ({{department}}) effective {{effective_date}}.\n\nCongratulations on reaching this milestone.\n\nSincerely,\nHuman Resources\n{{company_name}}',
    '{employee_name,employee_code,company_name,designation,department,effective_date}',
    true
  ),
  (
    'INCREMENT-STD',
    'increment_letter',
    'Compensation Revision Letter',
    'Revision of Compensation Effective {{effective_date}}',
    E'Dear {{employee_name}},\n\nIn recognition of your contributions as {{designation}} ({{employee_code}}), your annual CTC has been revised to {{ctc_inr}} effective {{effective_date}}.\n\nPlease treat compensation details as strictly confidential.\n\nSincerely,\nHuman Resources\n{{company_name}}',
    '{employee_name,employee_code,company_name,designation,ctc_inr,effective_date}',
    true
  ),
  (
    'RELIEVING-STD',
    'relieving_letter',
    'Relieving & Experience Letter',
    'Relieving Letter — {{employee_code}}',
    E'To Whomsoever It May Concern,\n\nThis is to certify that {{employee_name}} (Employee ID: {{employee_code}}) served with {{company_name}} from {{joining_date}} to {{exit_date}}, holding the designation of {{designation}}.\n\nThey have been relieved of all duties following completion of handover and exit formalities.\n\nFor {{company_name}},\nHuman Resources',
    '{employee_name,employee_code,company_name,designation,joining_date,exit_date}',
    false
  )
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.hr_letters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  letter_number TEXT NOT NULL UNIQUE,
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  template_id UUID REFERENCES public.hr_letter_templates(id) ON DELETE SET NULL,
  letter_type TEXT NOT NULL,
  title TEXT NOT NULL,
  rendered_subject TEXT NOT NULL,
  rendered_body TEXT NOT NULL,
  merge_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'approved', 'issued', 'acknowledged', 'revoked')),
  requires_acknowledgement BOOLEAN NOT NULL DEFAULT true,
  r2_file_key TEXT,
  file_id UUID REFERENCES public.files(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES public.profiles(id),
  approved_at TIMESTAMPTZ,
  issued_by UUID REFERENCES public.profiles(id),
  issued_at TIMESTAMPTZ,
  acknowledged_by UUID REFERENCES public.profiles(id),
  acknowledged_at TIMESTAMPTZ,
  acknowledgement_note TEXT,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hr_letters_emp ON public.hr_letters(employee_id, status, created_at DESC);

-- 3. Company Policies & Employee Acknowledgements
CREATE TABLE IF NOT EXISTS public.company_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('conduct', 'it_security', 'leave_attendance', 'posh', 'confidentiality', 'expense', 'other')),
  version TEXT NOT NULL DEFAULT '1.0',
  summary TEXT,
  content_markdown TEXT NOT NULL,
  file_id UUID REFERENCES public.files(id) ON DELETE SET NULL,
  requires_acknowledgement BOOLEAN NOT NULL DEFAULT true,
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.company_policies (code, title, category, version, summary, content_markdown, requires_acknowledgement)
VALUES
  (
    'POL-CODE-OF-CONDUCT',
    'Code of Conduct & Workplace Ethics',
    'conduct',
    '1.0',
    'Professional behavior, anti-harassment, conflict of interest, and workplace integrity guidelines.',
    E'# Esperance Code of Conduct\n\n1. Maintain respect, transparency, and accountability across all client and colleague interactions.\n2. Safeguard confidential client, candidate, and employee records in approved EOS systems only.\n3. Report conflicts of interest or policy violations promptly to HR or Administration.',
    true
  ),
  (
    'POL-INFOSEC',
    'Information Security & Data Confidentiality Policy',
    'it_security',
    '1.0',
    'Credential hygiene, R2/Supabase document handling, Aadhaar/PAN minimization, and device security.',
    E'# Information Security Policy\n\n1. Never share EOS credentials or export confidential employee/client records to unauthorized personal storage.\n2. Confidential KYC, banking, and payroll records must remain inside authorized EOS modules.\n3. Lock workstations when unattended and report lost company assets immediately.',
    true
  )
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.policy_acknowledgements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_id UUID NOT NULL REFERENCES public.company_policies(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  acknowledged_version TEXT NOT NULL,
  acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  note TEXT,
  UNIQUE (policy_id, employee_id, acknowledged_version)
);

-- 4. Probation Reviews, Appraisals, Training, Assets & Offboarding
CREATE TABLE IF NOT EXISTS public.probation_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reviewer_id UUID REFERENCES public.profiles(id),
  review_date DATE NOT NULL DEFAULT CURRENT_DATE,
  probation_end_date DATE,
  recommendation TEXT NOT NULL DEFAULT 'confirm' CHECK (recommendation IN ('confirm', 'extend', 'terminate')),
  extended_until DATE,
  summary TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved')),
  approved_by UUID REFERENCES public.profiles(id),
  approved_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.performance_appraisals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  cycle_name TEXT NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  self_review TEXT,
  manager_review TEXT,
  hr_notes TEXT,
  rating NUMERIC(3, 1) CHECK (rating IS NULL OR (rating >= 1.0 AND rating <= 5.0)),
  promotion_recommended BOOLEAN NOT NULL DEFAULT false,
  recommended_designation TEXT,
  recommended_increment_pct NUMERIC(5, 2),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'self_submitted', 'manager_reviewed', 'hr_finalized')),
  reviewer_id UUID REFERENCES public.profiles(id),
  finalized_by UUID REFERENCES public.profiles(id),
  finalized_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.employee_trainings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  provider TEXT,
  due_date DATE,
  completed_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned', 'in_progress', 'completed', 'overdue')),
  certificate_file_id UUID REFERENCES public.files(id) ON DELETE SET NULL,
  notes TEXT,
  assigned_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_tag TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('laptop', 'monitor', 'phone', 'sim', 'id_card', 'software', 'other')),
  serial_number TEXT,
  model TEXT,
  purchase_date DATE,
  purchase_value_paise BIGINT CHECK (purchase_value_paise IS NULL OR purchase_value_paise >= 0),
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'assigned', 'under_repair', 'retired')),
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.asset_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id UUID NOT NULL REFERENCES public.assets(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  assigned_by UUID REFERENCES public.profiles(id),
  issue_condition TEXT DEFAULT 'Good',
  returned_at TIMESTAMPTZ,
  returned_to UUID REFERENCES public.profiles(id),
  return_condition TEXT,
  clearance_status TEXT NOT NULL DEFAULT 'assigned' CHECK (clearance_status IN ('assigned', 'return_pending', 'returned', 'damaged', 'lost')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_asset_active_assignment ON public.asset_assignments(asset_id) WHERE returned_at IS NULL;

CREATE TABLE IF NOT EXISTS public.resignations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  resignation_date DATE NOT NULL DEFAULT CURRENT_DATE,
  requested_last_working_day DATE NOT NULL,
  approved_last_working_day DATE,
  notice_period_days INTEGER NOT NULL DEFAULT 30,
  reason_category TEXT NOT NULL CHECK (reason_category IN ('career_growth', 'compensation', 'relocation', 'personal', 'higher_studies', 'health', 'termination', 'other')),
  employee_comments TEXT,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'manager_reviewed', 'hr_approved', 'exit_in_progress', 'completed', 'withdrawn')),
  manager_reviewed_by UUID REFERENCES public.profiles(id),
  manager_reviewed_at TIMESTAMPTZ,
  hr_approved_by UUID REFERENCES public.profiles(id),
  hr_approved_at TIMESTAMPTZ,
  exit_interview_notes TEXT,
  completed_by UUID REFERENCES public.profiles(id),
  completed_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.exit_checklist_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  resignation_id UUID NOT NULL REFERENCES public.resignations(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  department_area TEXT NOT NULL CHECK (department_area IN ('it_access', 'assets', 'knowledge_transfer', 'crm_handover', 'finance_payroll', 'hr_exit')),
  label TEXT NOT NULL,
  is_cleared BOOLEAN NOT NULL DEFAULT false,
  cleared_by UUID REFERENCES public.profiles(id),
  cleared_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (resignation_id, department_area, label)
);

CREATE TABLE IF NOT EXISTS public.final_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  resignation_id UUID NOT NULL UNIQUE REFERENCES public.resignations(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  settlement_number TEXT NOT NULL UNIQUE,
  prorated_salary_paise BIGINT NOT NULL DEFAULT 0,
  leave_encashment_paise BIGINT NOT NULL DEFAULT 0,
  reimbursements_paise BIGINT NOT NULL DEFAULT 0,
  bonus_arrears_paise BIGINT NOT NULL DEFAULT 0,
  deductions_recovery_paise BIGINT NOT NULL DEFAULT 0,
  net_settlement_paise BIGINT NOT NULL DEFAULT 0,
  breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'approved', 'settled')),
  approved_by UUID REFERENCES public.profiles(id),
  approved_at TIMESTAMPTZ,
  settled_at TIMESTAMPTZ,
  r2_file_key TEXT,
  file_id UUID REFERENCES public.files(id) ON DELETE SET NULL,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Updated_at Triggers
DO $$
DECLARE tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'salary_components', 'salary_structures', 'employee_compensation', 'payroll_statutory_rules',
    'payroll_periods', 'payroll_items', 'reimbursement_claims', 'hr_letter_templates',
    'hr_letters', 'company_policies', 'probation_reviews', 'performance_appraisals',
    'employee_trainings', 'assets', 'asset_assignments', 'resignations',
    'exit_checklist_items', 'final_settlements'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_updated_at ON public.%I;', tbl, tbl);
    EXECUTE format('CREATE TRIGGER trg_%s_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();', tbl, tbl);
  END LOOP;
END $$;

-- RLS Enablement (Strict privacy on payroll/compensation/offboarding + own access)
ALTER TABLE public.salary_components ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.salary_structures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_compensation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_statutory_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reimbursement_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payslips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hr_letter_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hr_letters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.policy_acknowledgements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.probation_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.performance_appraisals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_trainings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resignations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exit_checklist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.final_settlements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS salary_components_select ON public.salary_components;
CREATE POLICY salary_components_select ON public.salary_components FOR SELECT
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS salary_components_write ON public.salary_components;
CREATE POLICY salary_components_write ON public.salary_components FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) = 'admin')
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) = 'admin');

DROP POLICY IF EXISTS salary_structures_select ON public.salary_structures;
CREATE POLICY salary_structures_select ON public.salary_structures FOR SELECT
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS salary_structures_write ON public.salary_structures;
CREATE POLICY salary_structures_write ON public.salary_structures FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS employee_comp_select ON public.employee_compensation;
CREATE POLICY employee_comp_select ON public.employee_compensation FOR SELECT
  USING ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())));

DROP POLICY IF EXISTS employee_comp_write ON public.employee_compensation;
CREATE POLICY employee_comp_write ON public.employee_compensation FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS statutory_rules_select ON public.payroll_statutory_rules;
CREATE POLICY statutory_rules_select ON public.payroll_statutory_rules FOR SELECT
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS statutory_rules_write ON public.payroll_statutory_rules;
CREATE POLICY statutory_rules_write ON public.payroll_statutory_rules FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) = 'admin')
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) = 'admin');

DROP POLICY IF EXISTS payroll_periods_select ON public.payroll_periods;
CREATE POLICY payroll_periods_select ON public.payroll_periods FOR SELECT
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS payroll_periods_write ON public.payroll_periods;
CREATE POLICY payroll_periods_write ON public.payroll_periods FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS payroll_items_select ON public.payroll_items;
CREATE POLICY payroll_items_select ON public.payroll_items FOR SELECT
  USING ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())));

DROP POLICY IF EXISTS payroll_items_write ON public.payroll_items;
CREATE POLICY payroll_items_write ON public.payroll_items FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS reimbursement_claims_select ON public.reimbursement_claims;
CREATE POLICY reimbursement_claims_select ON public.reimbursement_claims FOR SELECT
  USING ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())));

DROP POLICY IF EXISTS reimbursement_claims_write ON public.reimbursement_claims;
CREATE POLICY reimbursement_claims_write ON public.reimbursement_claims FOR ALL
  USING ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())))
  WITH CHECK ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())));

DROP POLICY IF EXISTS payslips_select ON public.payslips;
CREATE POLICY payslips_select ON public.payslips FOR SELECT
  USING ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())));

DROP POLICY IF EXISTS payslips_write ON public.payslips;
CREATE POLICY payslips_write ON public.payslips FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS hr_letter_templates_select ON public.hr_letter_templates;
CREATE POLICY hr_letter_templates_select ON public.hr_letter_templates FOR SELECT
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS hr_letter_templates_write ON public.hr_letter_templates;
CREATE POLICY hr_letter_templates_write ON public.hr_letter_templates FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS hr_letters_select ON public.hr_letters;
CREATE POLICY hr_letters_select ON public.hr_letters FOR SELECT
  USING (
    (select public.app_is_active()) AND (
      (select public.app_role()) IN ('admin', 'hr')
      OR (employee_id = (select auth.uid()) AND status IN ('issued', 'acknowledged'))
    )
  );

DROP POLICY IF EXISTS hr_letters_write ON public.hr_letters;
CREATE POLICY hr_letters_write ON public.hr_letters FOR ALL
  USING ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())))
  WITH CHECK ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())));

DROP POLICY IF EXISTS company_policies_select ON public.company_policies;
CREATE POLICY company_policies_select ON public.company_policies FOR SELECT
  USING ((select public.app_is_active()));

DROP POLICY IF EXISTS company_policies_write ON public.company_policies;
CREATE POLICY company_policies_write ON public.company_policies FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS policy_ack_all ON public.policy_acknowledgements;
CREATE POLICY policy_ack_all ON public.policy_acknowledgements FOR ALL
  USING ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())))
  WITH CHECK ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())));

DROP POLICY IF EXISTS probation_reviews_select ON public.probation_reviews;
CREATE POLICY probation_reviews_select ON public.probation_reviews FOR SELECT
  USING (
    (select public.app_is_active()) AND (
      (select public.app_role()) IN ('admin', 'hr')
      OR reviewer_id = (select auth.uid())
      OR employee_id = (select auth.uid())
      OR ((select public.app_role()) = 'manager' AND public.is_my_report(employee_id))
    )
  );

DROP POLICY IF EXISTS probation_reviews_write ON public.probation_reviews;
CREATE POLICY probation_reviews_write ON public.probation_reviews FOR ALL
  USING (
    (select public.app_is_active()) AND (
      (select public.app_role()) IN ('admin', 'hr')
      OR reviewer_id = (select auth.uid())
    )
  )
  WITH CHECK (
    (select public.app_is_active()) AND (
      (select public.app_role()) IN ('admin', 'hr')
      OR reviewer_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS performance_appraisals_all ON public.performance_appraisals;
CREATE POLICY performance_appraisals_all ON public.performance_appraisals FOR ALL
  USING (
    (select public.app_is_active()) AND (
      (select public.app_role()) IN ('admin', 'hr')
      OR employee_id = (select auth.uid())
      OR reviewer_id = (select auth.uid())
      OR ((select public.app_role()) = 'manager' AND public.is_my_report(employee_id))
    )
  )
  WITH CHECK (
    (select public.app_is_active()) AND (
      (select public.app_role()) IN ('admin', 'hr')
      OR employee_id = (select auth.uid())
      OR reviewer_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS employee_trainings_all ON public.employee_trainings;
CREATE POLICY employee_trainings_all ON public.employee_trainings FOR ALL
  USING ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())))
  WITH CHECK ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())));

DROP POLICY IF EXISTS assets_select ON public.assets;
CREATE POLICY assets_select ON public.assets FOR SELECT
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr', 'ops_manager', 'manager'));

DROP POLICY IF EXISTS assets_write ON public.assets;
CREATE POLICY assets_write ON public.assets FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr', 'ops_manager'))
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr', 'ops_manager'));

DROP POLICY IF EXISTS asset_assignments_select ON public.asset_assignments;
CREATE POLICY asset_assignments_select ON public.asset_assignments FOR SELECT
  USING ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr', 'ops_manager') OR employee_id = (select auth.uid())));

DROP POLICY IF EXISTS asset_assignments_write ON public.asset_assignments;
CREATE POLICY asset_assignments_write ON public.asset_assignments FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr', 'ops_manager'))
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr', 'ops_manager'));

DROP POLICY IF EXISTS resignations_all ON public.resignations;
CREATE POLICY resignations_all ON public.resignations FOR ALL
  USING (
    (select public.app_is_active()) AND (
      (select public.app_role()) IN ('admin', 'hr')
      OR employee_id = (select auth.uid())
      OR ((select public.app_role()) = 'manager' AND public.is_my_report(employee_id))
    )
  )
  WITH CHECK (
    (select public.app_is_active()) AND (
      (select public.app_role()) IN ('admin', 'hr')
      OR employee_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS exit_checklist_all ON public.exit_checklist_items;
CREATE POLICY exit_checklist_all ON public.exit_checklist_items FOR ALL
  USING (
    (select public.app_is_active()) AND (
      (select public.app_role()) IN ('admin', 'hr', 'ops_manager')
      OR employee_id = (select auth.uid())
    )
  )
  WITH CHECK (
    (select public.app_is_active()) AND (
      (select public.app_role()) IN ('admin', 'hr', 'ops_manager')
      OR employee_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS final_settlements_select ON public.final_settlements;
CREATE POLICY final_settlements_select ON public.final_settlements FOR SELECT
  USING ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())));

DROP POLICY IF EXISTS final_settlements_write ON public.final_settlements;
CREATE POLICY final_settlements_write ON public.final_settlements FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

-- 5. Seed Granular HRMS Permissions into role_permissions (preserving Admin's dynamic control)
INSERT INTO public.role_permissions (role, action, scope)
VALUES
  -- Admin receives full HRMS & Payroll controls
  ('admin', 'onboarding:read', 'all'),
  ('admin', 'onboarding:manage', 'all'),
  ('admin', 'employee:activate', 'all'),
  ('admin', 'leave_policy:manage', 'all'),
  ('admin', 'leave_balance:adjust', 'all'),
  ('admin', 'salary:read', 'all'),
  ('admin', 'salary:manage', 'all'),
  ('admin', 'payroll:read', 'all'),
  ('admin', 'payroll:manage', 'all'),
  ('admin', 'payroll:approve', 'all'),
  ('admin', 'payroll:publish', 'all'),
  ('admin', 'payslip:read', 'all'),
  ('admin', 'reimbursement:manage', 'all'),
  ('admin', 'hr_letter:read', 'all'),
  ('admin', 'hr_letter:manage', 'all'),
  ('admin', 'policy:manage', 'all'),
  ('admin', 'asset:manage', 'all'),
  ('admin', 'offboarding:manage', 'all'),
  ('admin', 'appraisal:manage', 'all'),
  ('admin', 'hr_report:export', 'all'),
  -- HR receives operational HR lifecycle + payroll prep (Admin retains final payroll approval & employee account activation)
  ('hr', 'onboarding:read', 'all'),
  ('hr', 'onboarding:manage', 'all'),
  ('hr', 'leave_policy:manage', 'all'),
  ('hr', 'leave_balance:adjust', 'all'),
  ('hr', 'salary:read', 'all'),
  ('hr', 'salary:manage', 'all'),
  ('hr', 'payroll:read', 'all'),
  ('hr', 'payroll:manage', 'all'),
  ('hr', 'payslip:read', 'all'),
  ('hr', 'reimbursement:manage', 'all'),
  ('hr', 'hr_letter:read', 'all'),
  ('hr', 'hr_letter:manage', 'all'),
  ('hr', 'policy:manage', 'all'),
  ('hr', 'asset:manage', 'all'),
  ('hr', 'offboarding:manage', 'all'),
  ('hr', 'appraisal:manage', 'all'),
  ('hr', 'hr_report:export', 'all'),
  -- Operations & Managers
  ('ops_manager', 'payslip:read', 'own'),
  ('ops_manager', 'hr_letter:read', 'own'),
  ('ops_manager', 'asset:manage', 'all'),
  ('ops_manager', 'appraisal:manage', 'team'),
  ('manager', 'payslip:read', 'own'),
  ('manager', 'hr_letter:read', 'own'),
  ('manager', 'appraisal:manage', 'team'),
  -- Sales roles: strict own self-service only
  ('sdr', 'payslip:read', 'own'),
  ('sdr', 'hr_letter:read', 'own'),
  ('bdm', 'payslip:read', 'own'),
  ('bdm', 'hr_letter:read', 'own'),
  ('sales', 'payslip:read', 'own'),
  ('sales', 'hr_letter:read', 'own')
ON CONFLICT (role, action) DO NOTHING;
