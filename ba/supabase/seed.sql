-- ============================================================================
-- Esperance Operating System (EOS V1.1)
-- Development Seed Data (Fictional Data Only — Never Use in Production)
-- ============================================================================

-- 1. Application Settings (Configurable Defaults for Pending Management Decisions)
INSERT INTO public.application_settings (key, value, description, is_sensitive)
VALUES
  ('company_profile', '{"name":"Esperance Tech Pvt. Ltd.","timezone":"Asia/Kolkata","currency":"INR"}'::jsonb, 'Company metadata and locale', false),
  ('transfer_policy', '{"require_manager_approval":true,"allow_direct_sdr_transfer":false,"allow_admin_ops_override":true}'::jsonb, 'Client transfer approval policy (V1.1 provisional default)', false),
  ('import_limits', '{"max_file_size_mb":15,"max_rows_per_batch":5000,"sdr_work_upload_enabled":true}'::jsonb, 'Spreadsheet upload limits and SDR parity flag', false),
  ('reporting_schedule', '{"reminder_ist":"18:00","deadline_ist":"19:00","escalation_ist":"21:00","snapshot_ist":"23:00"}'::jsonb, 'Daily reporting and KPI cron schedule in IST', false),
  ('auth_policy', '{"method":"email_password_only","public_signup_enabled":false,"magic_link_enabled":false,"require_first_login_password_change":true}'::jsonb, 'Admin-controlled email and password authentication policy', false)
ON CONFLICT (key) DO NOTHING;

-- 2. KPI Definitions (V1.1)
INSERT INTO public.kpi_definitions (code, name, description, applicable_role, period, unit, default_target, red_threshold, green_threshold, is_configurable_pending_approval)
VALUES
  ('sdr_daily_calls', 'SDR Daily Calls', 'Completed outbound calls per working day', 'sdr', 'daily', 'count', 50, 35, 50, false),
  ('sdr_monthly_meetings', 'SDR Monthly Meetings Set', 'Qualified meetings scheduled per month', 'sdr', 'monthly', 'count', 20, 15, 20, false),
  ('sdr_monthly_hot_leads', 'SDR Monthly Hot Leads', 'Unique qualified Hot leads generated per month', 'sdr', 'monthly', 'count', 15, 10, 15, true),
  ('sdr_monthly_accepted_transfers', 'SDR Accepted Transfers', 'Client transfers accepted by Manager/BDM/Sales', 'sdr', 'monthly', 'count', 12, 8, 12, true),
  ('bdm_monthly_meetings', 'BDM Meetings Attended', 'Client meetings completed per month', 'bdm', 'monthly', 'count', 20, 12, 20, true),
  ('bdm_monthly_proposals', 'BDM Proposals Sent', 'Commercial proposals sent per month', 'bdm', 'monthly', 'count', 12, 8, 12, true),
  ('bdm_monthly_deals_won', 'BDM Deals Won', 'Closed-won deals per month', 'bdm', 'monthly', 'count', 4, 2, 4, true),
  ('bdm_monthly_won_value', 'BDM Won Value (INR Paise)', 'Total won deal value in paise per month', 'bdm', 'monthly', 'paise', 150000000, 80000000, 150000000, true),
  ('sales_daily_calls', 'Sales Daily Calls', 'Validated logged and imported calls per day', 'sales', 'daily', 'count', 30, 20, 30, true),
  ('sales_monthly_deals_won', 'Sales Monthly Deals Won', 'Closed-won deals per month', 'sales', 'monthly', 'count', 5, 3, 5, true)
ON CONFLICT (code) DO NOTHING;

-- 3. Standard Service Catalogue (80% Standard / 20% Custom Baseline)
INSERT INTO public.services (code, name, description, is_standard, base_price_paise)
VALUES
  ('SRV-WEB-CORE', 'Enterprise Web Platform', 'Full-stack Next.js and cloud web application development', true, 45000000),
  ('SRV-GROWTH-CRM', 'CRM & Sales Automation', 'Pipeline setup, lead automation, and analytics integration', true, 25000000),
  ('SRV-CLOUD-OPS', 'Cloud Infrastructure & DevOps', 'CI/CD pipelines, monitoring, and security hardening', true, 18000000),
  ('SRV-PERF-MKT', 'B2B Demand & Lead Generation', 'Managed outbound lead qualification and campaign ops', true, 15000000),
  ('SRV-CUSTOM-ENG', 'Custom Engineering Retainer', 'Tailored architecture, integrations, or dedicated squad', false, 30000000)
ON CONFLICT (code) DO NOTHING;

-- 4. Terms Templates
INSERT INTO public.terms_templates (name, version, body_markdown, is_active)
VALUES
  (
    'Esperance Standard MSA & Commercial Terms',
    'v1.1',
    E'# Esperance Tech Pvt. Ltd. — Master Services Terms (v1.1)\n\n1. **Scope of Work**: Services delivered per confirmed Standard Catalogue and Custom Scope schedule.\n2. **Confidentiality**: Mutual NDA applies to all commercial, technical, and client materials.\n3. **Delivery Handover**: Post-activation delivery kickoff begins upon Operations acknowledgement.',
    true
  )
ON CONFLICT (name, version) DO NOTHING;

-- 5. Teams & Fictional Dev Profiles (only seeded when local auth.users is accessible)
DO $$
DECLARE
  v_team_alpha UUID := '11111111-1111-4111-8111-111111111101';
  v_team_enterprise UUID := '11111111-1111-4111-8111-111111111102';
  v_admin_id UUID := '22222222-2222-4222-8222-222222222201';
  v_ops_id UUID := '22222222-2222-4222-8222-222222222202';
  v_mgr_id UUID := '22222222-2222-4222-8222-222222222203';
  v_hr_id UUID := '22222222-2222-4222-8222-222222222204';
  v_sdr_id UUID := '22222222-2222-4222-8222-222222222205';
  v_bdm_id UUID := '22222222-2222-4222-8222-222222222206';
  v_sales_id UUID := '22222222-2222-4222-8222-222222222207';
  v_lead1 UUID := '33333333-3333-4333-8333-333333333301';
  v_lead2 UUID := '33333333-3333-4333-8333-333333333302';
  v_client1 UUID := '44444444-4444-4444-8444-444444444401';
  v_opening1 UUID := '55555555-5555-4555-8555-555555555501';
BEGIN
  INSERT INTO public.teams (id, name, code, description)
  VALUES
    (v_team_alpha, 'Inside Sales & SDR Pod A', 'POD-A', 'Outbound prospecting and initial client onboarding'),
    (v_team_enterprise, 'Enterprise Commercial', 'ENT-1', 'BDM & Sales closing and commercial onboarding')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.profiles (id, employee_code, full_name, email, phone, designation, role, team_id, reporting_manager_id, employment_status, joining_date, activated_at)
  VALUES
    (v_admin_id, 'ESP-E-0001', 'Aarav Mehta', 'admin.dev@esperancetech.local', '+919810000001', 'Platform Administrator', 'admin', NULL, NULL, 'active', '2025-01-10', now()),
    (v_ops_id, 'ESP-E-0002', 'Priya Nair', 'ops.dev@esperancetech.local', '+919810000002', 'Head of Operations', 'ops_manager', NULL, v_admin_id, 'active', '2025-02-01', now()),
    (v_mgr_id, 'ESP-E-0003', 'Rohan Kulkarni', 'manager.dev@esperancetech.local', '+919810000003', 'Sales Team Manager', 'manager', v_team_alpha, v_ops_id, 'active', '2025-03-01', now()),
    (v_hr_id, 'ESP-E-0004', 'Ananya Sharma', 'hr.dev@esperancetech.local', '+919810000004', 'People & Talent Lead', 'hr', NULL, v_admin_id, 'active', '2025-03-15', now()),
    (v_sdr_id, 'ESP-E-0005', 'Kabir Verma', 'sdr.dev@esperancetech.local', '+919810000005', 'Senior SDR', 'sdr', v_team_alpha, v_mgr_id, 'active', '2025-05-01', now()),
    (v_bdm_id, 'ESP-E-0006', 'Meera Iyer', 'bdm.dev@esperancetech.local', '+919810000006', 'Business Development Manager', 'bdm', v_team_enterprise, v_mgr_id, 'active', '2025-05-15', now()),
    (v_sales_id, 'ESP-E-0007', 'Vikram Joshi', 'sales.dev@esperancetech.local', '+919810000007', 'Account Executive', 'sales', v_team_enterprise, v_mgr_id, 'active', '2025-06-01', now())
  ON CONFLICT (id) DO NOTHING;

  UPDATE public.teams SET manager_id = v_mgr_id WHERE id IN (v_team_alpha, v_team_enterprise) AND manager_id IS NULL;

  INSERT INTO public.leads (
    id, lead_code, company_name, contact_name, designation, phone, normalized_phone,
    email, normalized_email, industry, city, lead_source, status, interested,
    original_generator_id, current_handler_id, team_id, created_by
  )
  VALUES
    (v_lead1, 'ESP-L-000001', 'Kinetix Logistics Pvt. Ltd.', 'Suresh Babu', 'VP Operations', '+919820111222', '+919820111222', 'suresh@kinetix.example', 'suresh@kinetix.example', 'Logistics', 'Bengaluru', 'outbound_call', 'hot', true, v_sdr_id, v_bdm_id, v_team_enterprise, v_sdr_id),
    (v_lead2, 'ESP-L-000002', 'Verve FinTech Solutions', 'Neha Kapoor', 'Head of Growth', '+919820333444', '+919820333444', 'neha@vervefin.example', 'neha@vervefin.example', 'FinTech', 'Mumbai', 'linkedin', 'warm', false, v_sdr_id, v_sdr_id, v_team_alpha, v_sdr_id)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.clients (
    id, client_code, lead_id, original_generator_id, current_handler_id, team_id,
    company_name, primary_contact_name, primary_contact_phone, primary_contact_email,
    industry, city, status, onboarding_status, created_by
  )
  VALUES
    (v_client1, 'ESP-C-000001', v_lead1, v_sdr_id, v_bdm_id, v_team_enterprise, 'Kinetix Logistics Pvt. Ltd.', 'Suresh Babu', '+919820111222', 'suresh@kinetix.example', 'Logistics', 'Bengaluru', 'prospect', 'not_started', v_sdr_id)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.job_openings (id, title, department, team_id, hiring_manager_id, target_role, openings_count, status, location, created_by)
  VALUES
    (v_opening1, 'Enterprise SDR', 'Revenue Operations', v_team_alpha, v_mgr_id, 'sdr', 2, 'open', 'Bengaluru (Hybrid)', v_hr_id)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.candidates (job_opening_id, full_name, email, phone, stage, source, created_by)
  VALUES
    (v_opening1, 'Devika Menon', 'devika.candidate@example.com', '+919845000111', 'interview', 'LinkedIn', v_hr_id)
  ON CONFLICT DO NOTHING;
END $$;
