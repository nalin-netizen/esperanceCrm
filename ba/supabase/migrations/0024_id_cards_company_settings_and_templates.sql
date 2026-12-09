-- ============================================================================
-- Esperance Operating System (EOS)
-- Migration 0024: Company Document Settings, Employee ID Cards, QR Verification
--                 & Complete 25-Template HR Document Library
-- ============================================================================

-- 1. Centralized Company Brand & Document Settings
CREATE TABLE IF NOT EXISTS public.company_document_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  singleton_key TEXT NOT NULL UNIQUE DEFAULT 'default',
  company_legal_name TEXT NOT NULL DEFAULT 'Esperance Tech Pvt. Ltd.',
  brand_name TEXT NOT NULL DEFAULT 'Esperance',
  registered_address TEXT NOT NULL DEFAULT 'Sky City Building, 13th Floor, Unit 1306, Office A204, Gachibowli, Hyderabad 500032',
  office_address TEXT NOT NULL DEFAULT 'Sky City Building, 13th Floor, Unit 1306, Office A204, Gachibowli, Hyderabad 500032',
  official_email TEXT NOT NULL DEFAULT 'hello@theesperance.com',
  official_phone TEXT DEFAULT '+91 40 0000 0000',
  website TEXT NOT NULL DEFAULT 'theesperance.com',
  registration_number TEXT,
  authorized_signatory_name TEXT NOT NULL DEFAULT 'Human Resources',
  authorized_signatory_title TEXT NOT NULL DEFAULT 'Head of People Operations',
  logo_file_id UUID REFERENCES public.files(id) ON DELETE SET NULL,
  signatory_file_id UUID REFERENCES public.files(id) ON DELETE SET NULL,
  primary_color TEXT NOT NULL DEFAULT '#A3E635',
  secondary_color TEXT NOT NULL DEFAULT '#11130E',
  light_surface_color TEXT NOT NULL DEFAULT '#F5F5F0',
  card_tagline TEXT NOT NULL DEFAULT 'Become the brand buyers think of first.',
  card_disclaimer TEXT NOT NULL DEFAULT 'Property of Esperance. Wear visibly on premises. Non-transferable. Report loss immediately.',
  employee_id_prefix TEXT NOT NULL DEFAULT 'ESP-E-',
  employee_id_padding INTEGER NOT NULL DEFAULT 4 CHECK (employee_id_padding >= 3 AND employee_id_padding <= 8),
  header_text TEXT DEFAULT 'Esperance Operating System · Official Document',
  footer_text TEXT DEFAULT 'Generated via Esperance Operating System (EOS). Confidential.',
  updated_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.company_document_settings (singleton_key)
VALUES ('default')
ON CONFLICT (singleton_key) DO NOTHING;

-- Update Employee ID generator to respect configurable Admin prefix & padding atomically
CREATE OR REPLACE FUNCTION public.generate_employee_code()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_prefix TEXT := 'ESP-E-';
  v_pad INTEGER := 4;
  v_seq BIGINT;
BEGIN
  SELECT COALESCE(NULLIF(trim(employee_id_prefix), ''), 'ESP-E-'), COALESCE(employee_id_padding, 4)
    INTO v_prefix, v_pad
  FROM public.company_document_settings
  WHERE singleton_key = 'default'
  LIMIT 1;

  v_seq := nextval('public.employee_code_seq');
  RETURN v_prefix || LPAD(v_seq::TEXT, GREATEST(3, v_pad), '0');
END;
$$;

-- Optional blood group on private HR table (configurable visibility on ID card)
ALTER TABLE public.employee_private
  ADD COLUMN IF NOT EXISTS blood_group TEXT CHECK (blood_group IS NULL OR blood_group IN ('A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'));

-- 2. Editable Employee ID Card Templates
CREATE TABLE IF NOT EXISTS public.id_card_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  orientation TEXT NOT NULL DEFAULT 'portrait' CHECK (orientation IN ('portrait', 'landscape')),
  width_mm NUMERIC(6, 2) NOT NULL DEFAULT 53.98,
  height_mm NUMERIC(6, 2) NOT NULL DEFAULT 85.60,
  primary_color TEXT NOT NULL DEFAULT '#A3E635',
  secondary_color TEXT NOT NULL DEFAULT '#11130E',
  light_bg_color TEXT NOT NULL DEFAULT '#F5F5F0',
  tagline_text TEXT NOT NULL DEFAULT 'Become the brand buyers think of first.',
  disclaimer_text TEXT NOT NULL DEFAULT 'Property of Esperance. Wear visibly on premises. Non-transferable. Report loss immediately.',
  return_instructions TEXT NOT NULL DEFAULT 'IF FOUND, RETURN TO',
  show_blood_group BOOLEAN NOT NULL DEFAULT true,
  show_emergency_contact BOOLEAN NOT NULL DEFAULT true,
  show_department BOOLEAN NOT NULL DEFAULT true,
  show_joining_date BOOLEAN NOT NULL DEFAULT false,
  show_valid_thru BOOLEAN NOT NULL DEFAULT true,
  show_qr BOOLEAN NOT NULL DEFAULT true,
  show_signatory BOOLEAN NOT NULL DEFAULT true,
  validity_months INTEGER NOT NULL DEFAULT 24 CHECK (validity_months >= 1 AND validity_months <= 120),
  is_default BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  version_number INTEGER NOT NULL DEFAULT 1,
  logo_file_id UUID REFERENCES public.files(id) ON DELETE SET NULL,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.id_card_templates (
  code, name, orientation, width_mm, height_mm, primary_color, secondary_color, light_bg_color, is_default
)
VALUES
  (
    'ESP-CARD-PORTRAIT',
    'Esperance Official Portrait ID Card (CR80)',
    'portrait',
    53.98,
    85.60,
    '#A3E635',
    '#11130E',
    '#F5F5F0',
    true
  ),
  (
    'ESP-CARD-LANDSCAPE',
    'Esperance Landscape ID Card (CR80)',
    'landscape',
    85.60,
    53.98,
    '#A3E635',
    '#11130E',
    '#F5F5F0',
    false
  )
ON CONFLICT (code) DO NOTHING;

-- 3. Issued Employee ID Cards (Versioned + Opaque QR Verification Token)
CREATE TABLE IF NOT EXISTS public.employee_id_cards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  template_id UUID NOT NULL REFERENCES public.id_card_templates(id) ON DELETE RESTRICT,
  card_number TEXT NOT NULL,
  version_number INTEGER NOT NULL DEFAULT 1 CHECK (version_number >= 1),
  status TEXT NOT NULL DEFAULT 'active' CHECK (
    status IN ('draft', 'issued', 'active', 'replacement_requested', 'revoked', 'expired', 'superseded')
  ),
  qr_verification_token TEXT NOT NULL UNIQUE,
  issued_month_label TEXT NOT NULL,
  valid_thru_label TEXT NOT NULL,
  blood_group TEXT,
  emergency_phone_display TEXT,
  base_location TEXT NOT NULL DEFAULT 'Hyderabad',
  snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  r2_pdf_key TEXT,
  pdf_file_id UUID REFERENCES public.files(id) ON DELETE SET NULL,
  replacement_requested_at TIMESTAMPTZ,
  replacement_reason TEXT,
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES public.profiles(id),
  revoke_reason TEXT,
  issued_by UUID REFERENCES public.profiles(id),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employee_id_cards_emp ON public.employee_id_cards(employee_id, version_number DESC);
CREATE INDEX IF NOT EXISTS idx_employee_id_cards_token ON public.employee_id_cards(qr_verification_token);

-- 4. Expand HR Document Templates Library to full 25 Mandatory Templates + Versioning/Approval
ALTER TABLE public.hr_letter_templates
  ADD COLUMN IF NOT EXISTS version_number INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('draft', 'approved', 'archived')),
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS header_enabled BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS footer_enabled BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_logo BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_signatory BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE public.hr_letter_templates DROP CONSTRAINT IF EXISTS hr_letter_templates_letter_type_check;
ALTER TABLE public.hr_letter_templates
  ADD CONSTRAINT hr_letter_templates_letter_type_check CHECK (
    letter_type IN (
      'offer_letter', 'appointment_letter', 'employment_agreement', 'internship_offer',
      'joining_letter', 'id_card', 'monthly_payslip', 'salary_annexure',
      'probation_confirmation', 'probation_extension', 'increment_letter', 'salary_revision',
      'promotion_letter', 'transfer_letter', 'employment_verification', 'bonafide_letter',
      'noc_letter', 'experience_letter', 'relieving_letter', 'resignation_acceptance',
      'internship_certificate', 'fnf_settlement', 'asset_acknowledgement',
      'confidentiality_agreement', 'policy_acknowledgement', 'warning_letter', 'pip_letter', 'custom'
    )
  );

ALTER TABLE public.hr_letters
  ADD COLUMN IF NOT EXISTS template_version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE public.hr_letters DROP CONSTRAINT IF EXISTS hr_letters_status_check;
ALTER TABLE public.hr_letters
  ADD CONSTRAINT hr_letters_status_check CHECK (
    status IN ('draft', 'pending_approval', 'approved', 'issued', 'acknowledged', 'accepted', 'declined', 'superseded', 'revoked')
  );

-- Seed complete library of remaining editable HR templates cleanly
INSERT INTO public.hr_letter_templates (code, letter_type, title, subject_template, body_template, variables, requires_acknowledgement, status)
VALUES
  ('EMP-AGREEMENT-STD', 'employment_agreement', 'Employment Agreement', 'Employment Agreement — {{employee_name}} ({{employee_code}})', E'This Employment Agreement is entered on {{effective_date}} between {{company_name}} ("Company") and {{employee_name}} (Employee ID: {{employee_code}}).\n\n1. Position & Duties: Employed as {{designation}} in {{department}} reporting to {{reporting_manager}} at {{work_location}}.\n2. Compensation: Annual CTC of {{annual_ctc}} subject to approved compensation annexure.\n3. Confidentiality & Policies: Employee agrees to comply with company policies, NDA, and notice period of {{notice_period}}.\n\nFor {{company_name}}\n{{authorized_signatory}}', '{company_name,employee_name,employee_code,designation,department,reporting_manager,work_location,annual_ctc,notice_period,effective_date,authorized_signatory}', true, 'approved'),
  ('INTERN-OFFER-STD', 'internship_offer', 'Internship Offer Letter', 'Internship Offer at {{company_name}} — {{designation}}', E'Dear {{employee_name}},\n\nWe are delighted to offer you an Internship as {{designation}} in the {{department}} team at {{company_name}} starting {{joining_date}}.\n\nMonthly Stipend / Compensation: {{monthly_gross}}.\n\nPlease confirm your acceptance.\n\nWarm regards,\n{{authorized_signatory}}\n{{company_name}}', '{employee_name,designation,department,company_name,joining_date,monthly_gross,authorized_signatory}', true, 'approved'),
  ('JOINING-LETTER-STD', 'joining_letter', 'Joining Confirmation Letter', 'Joining Confirmation — {{employee_code}}', E'Dear {{employee_name}},\n\nWelcome to {{company_name}}. This confirms your official joining on {{joining_date}} as {{designation}} ({{department}}), with Employee ID {{employee_code}} and work base {{work_location}}.\n\nSincerely,\n{{authorized_signatory}}\n{{company_name}}', '{employee_name,employee_code,company_name,joining_date,designation,department,work_location,authorized_signatory}', false, 'approved'),
  ('SALARY-ANNEXURE-STD', 'salary_annexure', 'Salary Structure Annexure', 'Compensation Breakdown Annexure — {{employee_code}}', E'Employee: {{employee_name}} ({{employee_code}})\nDesignation: {{designation}} | Effective Date: {{effective_date}}\n\nAnnual CTC: {{annual_ctc}}\nMonthly Gross: {{monthly_gross}}\nBasic Salary (Monthly): {{basic_salary}}\nHRA (Monthly): {{hra}}\n\nNote: CTC includes guaranteed monthly gross plus applicable employer contributions/benefits if enabled. Statutory deductions apply as configured by Admin.\n\n{{authorized_signatory}}', '{employee_name,employee_code,designation,effective_date,annual_ctc,monthly_gross,basic_salary,hra,authorized_signatory}', false, 'approved'),
  ('PROBATION-EXT-STD', 'probation_extension', 'Probation Extension Letter', 'Extension of Probation Period — {{employee_code}}', E'Dear {{employee_name}},\n\nFollowing your probation review on {{letter_date}}, your probation period has been extended to {{probation_end_date}} to support alignment with role expectations.\n\nSincerely,\n{{authorized_signatory}}\n{{company_name}}', '{employee_name,employee_code,letter_date,probation_end_date,authorized_signatory,company_name}', true, 'approved'),
  ('SALARY-REV-STD', 'salary_revision', 'Salary Revision Letter', 'Compensation Revision Effective {{effective_date}}', E'Dear {{employee_name}},\n\nWe are pleased to revise your annual CTC as {{designation}} ({{employee_code}}) to {{annual_ctc}} (Monthly Gross: {{monthly_gross}}) effective {{effective_date}}.\n\nSincerely,\n{{authorized_signatory}}\n{{company_name}}', '{employee_name,designation,employee_code,annual_ctc,monthly_gross,effective_date,authorized_signatory,company_name}', true, 'approved'),
  ('PROMOTION-STD', 'promotion_letter', 'Promotion Letter', 'Promotion Confirmation — {{employee_code}}', E'Dear {{employee_name}},\n\nCongratulations on your promotion to {{designation}} in the {{department}} department effective {{effective_date}}, with revised annual CTC of {{annual_ctc}}.\n\nBest wishes,\n{{authorized_signatory}}\n{{company_name}}', '{employee_name,employee_code,designation,department,effective_date,annual_ctc,authorized_signatory,company_name}', true, 'approved'),
  ('TRANSFER-STD', 'transfer_letter', 'Transfer / Location Change Letter', 'Role / Location Transfer — {{employee_code}}', E'Dear {{employee_name}},\n\nEffective {{effective_date}}, your assignment has been updated to {{department}} at {{work_location}}, reporting to {{reporting_manager}}.\n\nSincerely,\n{{authorized_signatory}}\n{{company_name}}', '{employee_name,employee_code,effective_date,department,work_location,reporting_manager,authorized_signatory,company_name}', true, 'approved'),
  ('EMP-VERIFY-STD', 'employment_verification', 'Employment Verification Letter', 'Verification of Employment — {{employee_code}}', E'To Whomsoever It May Concern,\n\nThis certifies that {{employee_name}} (Employee ID: {{employee_code}}) is an active {{employment_type}} employee of {{company_name}} since {{joining_date}}, currently holding the role of {{designation}}.\n\nIssued on {{letter_date}}.\n{{authorized_signatory}}\n{{company_name}}', '{employee_name,employee_code,employment_type,company_name,joining_date,designation,letter_date,authorized_signatory}', false, 'approved'),
  ('BONAFIDE-STD', 'bonafide_letter', 'Bonafide Certificate', 'Bonafide Employee Certificate — {{employee_code}}', E'To Whomsoever It May Concern,\n\nThis is to certify that {{employee_name}} (Employee ID: {{employee_code}}) is a bonafide employee working at {{company_name}} ({{work_location}}) since {{joining_date}}.\n\nIssued on {{letter_date}}.\n{{authorized_signatory}}', '{employee_name,employee_code,company_name,work_location,joining_date,letter_date,authorized_signatory}', false, 'approved'),
  ('NOC-STD', 'noc_letter', 'No Objection Certificate (NOC)', 'No Objection Certificate — {{employee_code}}', E'To Whomsoever It May Concern,\n\n{{company_name}} has no objection to {{employee_name}} (Employee ID: {{employee_code}}, {{designation}}) applying for the stated personal/travel/academic purpose, subject to approved leave policies.\n\nDate: {{letter_date}}\n{{authorized_signatory}}', '{company_name,employee_name,employee_code,designation,letter_date,authorized_signatory}', false, 'approved'),
  ('EXPERIENCE-STD', 'experience_letter', 'Experience Letter', 'Experience Certificate — {{employee_code}}', E'To Whomsoever It May Concern,\n\nThis is to certify that {{employee_name}}, Employee ID {{employee_code}}, was employed with {{company_name}} as {{designation}} ({{department}}) from {{joining_date}} to {{last_working_day}}.\n\nWe wish them every success in future endeavors.\n\nFor {{company_name}}\n{{authorized_signatory}}\nDate: {{letter_date}}', '{employee_name,employee_code,company_name,designation,department,joining_date,last_working_day,authorized_signatory,letter_date}', false, 'approved'),
  ('RESIGN-ACC-STD', 'resignation_acceptance', 'Resignation Acceptance Letter', 'Acceptance of Resignation — {{employee_code}}', E'Dear {{employee_name}},\n\nYour resignation has been accepted. Your approved last working day with {{company_name}} is {{last_working_day}}.\n\nPlease complete handover and exit clearances before your relieving date.\n\nSincerely,\n{{authorized_signatory}}', '{employee_name,employee_code,company_name,last_working_day,authorized_signatory}', true, 'approved'),
  ('INTERN-CERT-STD', 'internship_certificate', 'Internship Completion Certificate', 'Internship Completion Certificate — {{employee_name}}', E'To Whomsoever It May Concern,\n\nThis certifies that {{employee_name}} successfully completed an internship as {{designation}} in the {{department}} team at {{company_name}} from {{joining_date}} to {{last_working_day}}.\n\n{{authorized_signatory}}\n{{company_name}}', '{employee_name,designation,department,company_name,joining_date,last_working_day,authorized_signatory}', false, 'approved'),
  ('ASSET-ACK-STD', 'asset_acknowledgement', 'Asset Acknowledgement Form', 'Company Asset Handover Acknowledgement — {{employee_code}}', E'I, {{employee_name}} ({{employee_code}}), acknowledge receipt of the company assets assigned in Esperance Operating System on {{letter_date}} and agree to return them in good working condition upon exit or request.\n\nEmployee Acknowledgement: {{employee_name}}', '{employee_name,employee_code,letter_date}', true, 'approved'),
  ('NDA-CONF-STD', 'confidentiality_agreement', 'Confidentiality & NDA Agreement', 'Non-Disclosure & Confidentiality Agreement — {{employee_code}}', E'This Confidentiality Agreement binds {{employee_name}} ({{employee_code}}) at {{company_name}} effective {{effective_date}} to protect client data, KYC/banking records, source code, and business operations.\n\n{{authorized_signatory}}', '{employee_name,employee_code,company_name,effective_date,authorized_signatory}', true, 'approved'),
  ('POL-ACK-STD', 'policy_acknowledgement', 'Policy Acknowledgement Letter', 'Company Policy Compliance Acknowledgement — {{employee_code}}', E'Dear {{employee_name}},\n\nThis confirms your acknowledgement of active company policies published in {{company_name}} on {{letter_date}}.\n\nHuman Resources\n{{company_name}}', '{employee_name,employee_code,company_name,letter_date}', true, 'approved'),
  ('FNF-STMT-STD', 'fnf_settlement', 'Full & Final Settlement Letter', 'Full & Final Settlement — {{employee_code}}', E'Dear {{employee_name}},\n\nEnclosed is your approved Full & Final Settlement summary following your last working day {{last_working_day}} with {{company_name}}.\n\nSincerely,\n{{authorized_signatory}}', '{employee_name,employee_code,last_working_day,company_name,authorized_signatory}', false, 'approved')
ON CONFLICT (code) DO NOTHING;

-- Updated_at Triggers
DO $$
DECLARE tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['company_document_settings', 'id_card_templates', 'employee_id_cards']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_updated_at ON public.%I;', tbl, tbl);
    EXECUTE format('CREATE TRIGGER trg_%s_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();', tbl, tbl);
  END LOOP;
END $$;

-- RLS Enablement
ALTER TABLE public.company_document_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.id_card_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_id_cards ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS company_doc_settings_select ON public.company_document_settings;
CREATE POLICY company_doc_settings_select ON public.company_document_settings FOR SELECT
  USING ((select public.app_is_active()));

DROP POLICY IF EXISTS company_doc_settings_write ON public.company_document_settings;
CREATE POLICY company_doc_settings_write ON public.company_document_settings FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) = 'admin');

DROP POLICY IF EXISTS id_card_templates_select ON public.id_card_templates;
CREATE POLICY id_card_templates_select ON public.id_card_templates FOR SELECT
  USING ((select public.app_is_active()));

DROP POLICY IF EXISTS id_card_templates_write ON public.id_card_templates;
CREATE POLICY id_card_templates_write ON public.id_card_templates FOR ALL
  USING ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((select public.app_is_active()) AND (select public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS employee_id_cards_select ON public.employee_id_cards;
CREATE POLICY employee_id_cards_select ON public.employee_id_cards FOR SELECT
  USING (
    (select public.app_is_active()) AND (
      (select public.app_role()) IN ('admin', 'hr')
      OR employee_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS employee_id_cards_write ON public.employee_id_cards;
CREATE POLICY employee_id_cards_write ON public.employee_id_cards FOR ALL
  USING ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())))
  WITH CHECK ((select public.app_is_active()) AND ((select public.app_role()) IN ('admin', 'hr') OR employee_id = (select auth.uid())));

-- Seed new ID Card & Template permissions
INSERT INTO public.role_permissions (role, action, scope)
VALUES
  ('admin', 'id_card:generate', 'all'),
  ('admin', 'id_card:revoke', 'all'),
  ('admin', 'id_card:manage_templates', 'all'),
  ('admin', 'template:manage', 'all'),
  ('hr', 'id_card:generate', 'all'),
  ('hr', 'id_card:revoke', 'all'),
  ('hr', 'id_card:manage_templates', 'all'),
  ('hr', 'template:manage', 'all'),
  ('ops_manager', 'id_card:generate', 'own'),
  ('manager', 'id_card:generate', 'own'),
  ('sdr', 'id_card:generate', 'own'),
  ('bdm', 'id_card:generate', 'own'),
  ('sales', 'id_card:generate', 'own')
ON CONFLICT (role, action) DO NOTHING;
