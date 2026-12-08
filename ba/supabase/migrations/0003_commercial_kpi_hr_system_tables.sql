-- ============================================================================
-- Esperance Operating System (EOS V1.1)
-- Migration 0003: Commercial, Performance/KPI, HR & System Tables
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Commercial: Deals, Proposals, Services, Terms Templates
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.deals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_code TEXT NOT NULL UNIQUE DEFAULT public.generate_deal_code(),
  lead_id UUID NOT NULL REFERENCES public.leads(id),
  client_id UUID NOT NULL REFERENCES public.clients(id),
  owner_id UUID NOT NULL REFERENCES public.profiles(id),
  team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  stage public.deal_stage NOT NULL DEFAULT 'meeting_completed',
  value_paise BIGINT NOT NULL DEFAULT 0 CHECK (value_paise >= 0),
  expected_close_date DATE,
  won_at TIMESTAMPTZ,
  lost_at TIMESTAMPTZ,
  lost_reason TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id),
  CONSTRAINT chk_deals_lost_reason CHECK (stage <> 'lost' OR (lost_reason IS NOT NULL AND length(trim(lost_reason)) > 0))
);

CREATE INDEX IF NOT EXISTS idx_deals_owner_stage ON public.deals(owner_id, stage);
CREATE INDEX IF NOT EXISTS idx_deals_client ON public.deals(client_id);
CREATE INDEX IF NOT EXISTS idx_deals_stage ON public.deals(stage);

CREATE TABLE IF NOT EXISTS public.proposals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id UUID NOT NULL REFERENCES public.deals(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES public.clients(id),
  version INTEGER NOT NULL CHECK (version > 0),
  title TEXT NOT NULL,
  r2_file_key TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0),
  status public.proposal_status NOT NULL DEFAULT 'draft',
  proposed_value_paise BIGINT CHECK (proposed_value_paise IS NULL OR proposed_value_paise >= 0),
  sent_at TIMESTAMPTZ,
  responded_at TIMESTAMPTZ,
  notes TEXT,
  uploaded_by UUID NOT NULL REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id),
  UNIQUE (deal_id, version)
);

CREATE INDEX IF NOT EXISTS idx_proposals_deal ON public.proposals(deal_id, version DESC);

CREATE TABLE IF NOT EXISTS public.services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  is_standard BOOLEAN NOT NULL DEFAULT true,
  base_price_paise BIGINT NOT NULL CHECK (base_price_paise >= 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id)
);

CREATE TABLE IF NOT EXISTS public.client_services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  deal_id UUID NOT NULL REFERENCES public.deals(id),
  service_id UUID REFERENCES public.services(id),
  service_name TEXT NOT NULL,
  is_custom BOOLEAN NOT NULL DEFAULT false,
  custom_scope TEXT,
  negotiated_price_paise BIGINT NOT NULL CHECK (negotiated_price_paise >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id),
  UNIQUE (client_id, deal_id, service_name)
);

CREATE TABLE IF NOT EXISTS public.terms_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  body_markdown TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id),
  UNIQUE (name, version)
);

CREATE TABLE IF NOT EXISTS public.client_terms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  deal_id UUID NOT NULL REFERENCES public.deals(id),
  terms_template_id UUID REFERENCES public.terms_templates(id),
  terms_version TEXT NOT NULL,
  acceptance_method TEXT NOT NULL CHECK (acceptance_method IN ('signed_pdf', 'email_link')),
  accepted_by_name TEXT NOT NULL,
  accepted_by_email TEXT,
  accepted_at TIMESTAMPTZ NOT NULL,
  acceptance_token_hash TEXT UNIQUE,
  acceptance_token_expires_at TIMESTAMPTZ,
  signed_file_key TEXT,
  recorded_by UUID NOT NULL REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id),
  UNIQUE (client_id, deal_id)
);

-- ----------------------------------------------------------------------------
-- Performance: Daily Updates, KPI Definitions, Targets, Snapshots, Calendars
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.working_calendars (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  calendar_date DATE NOT NULL UNIQUE,
  is_working_day BOOLEAN NOT NULL DEFAULT true,
  holiday_name TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id)
);

CREATE TABLE IF NOT EXISTS public.daily_updates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  work_date DATE NOT NULL,
  role public.app_role NOT NULL,
  auto_counts JSONB NOT NULL DEFAULT '{}'::jsonb,
  summary TEXT NOT NULL,
  accomplishments TEXT NOT NULL,
  blockers TEXT,
  tomorrow_plan TEXT NOT NULL,
  status public.daily_update_status NOT NULL DEFAULT 'not_submitted',
  submitted_at TIMESTAMPTZ,
  reviewed_by UUID REFERENCES public.profiles(id),
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id),
  UNIQUE (user_id, work_date)
);

CREATE INDEX IF NOT EXISTS idx_daily_updates_date_status ON public.daily_updates(work_date DESC, status);

CREATE TABLE IF NOT EXISTS public.daily_update_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  daily_update_id UUID NOT NULL REFERENCES public.daily_updates(id) ON DELETE CASCADE,
  previous_summary TEXT,
  previous_accomplishments TEXT,
  previous_blockers TEXT,
  previous_tomorrow_plan TEXT,
  revision_reason TEXT NOT NULL,
  revised_by UUID NOT NULL REFERENCES public.profiles(id),
  revised_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.kpi_definitions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  applicable_role public.app_role NOT NULL,
  period public.kpi_period NOT NULL,
  unit TEXT NOT NULL DEFAULT 'count',
  default_target BIGINT NOT NULL CHECK (default_target >= 0),
  red_threshold BIGINT NOT NULL CHECK (red_threshold >= 0),
  green_threshold BIGINT NOT NULL CHECK (green_threshold >= 0),
  is_configurable_pending_approval BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id)
);

CREATE TABLE IF NOT EXISTS public.targets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kpi_code TEXT NOT NULL REFERENCES public.kpi_definitions(code),
  applicable_role public.app_role,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  period public.kpi_period NOT NULL,
  effective_from DATE NOT NULL,
  effective_to DATE,
  target_value BIGINT NOT NULL CHECK (target_value >= 0),
  red_threshold BIGINT NOT NULL CHECK (red_threshold >= 0),
  green_threshold BIGINT NOT NULL CHECK (green_threshold >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id),
  CONSTRAINT chk_targets_scope CHECK (user_id IS NOT NULL OR applicable_role IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_targets_lookup ON public.targets(kpi_code, user_id, applicable_role, effective_from DESC);

CREATE TABLE IF NOT EXISTS public.kpi_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  kpi_code TEXT NOT NULL REFERENCES public.kpi_definitions(code),
  period public.kpi_period NOT NULL,
  period_start DATE NOT NULL,
  actual_value BIGINT NOT NULL DEFAULT 0,
  target_value BIGINT NOT NULL DEFAULT 0,
  expected_to_date NUMERIC(12, 2) NOT NULL DEFAULT 0,
  rag_status public.rag_status NOT NULL DEFAULT 'red',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, kpi_code, period, period_start)
);

CREATE INDEX IF NOT EXISTS idx_kpi_snapshots_period ON public.kpi_snapshots(period, period_start DESC, user_id);

-- ----------------------------------------------------------------------------
-- HR & Employee Records (Confidential Data Isolated)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.job_openings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  department TEXT,
  team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  hiring_manager_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  target_role public.app_role,
  openings_count INTEGER NOT NULL DEFAULT 1 CHECK (openings_count > 0),
  status public.job_opening_status NOT NULL DEFAULT 'open',
  description TEXT,
  location TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id)
);

CREATE TABLE IF NOT EXISTS public.candidates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_opening_id UUID NOT NULL REFERENCES public.job_openings(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  resume_file_key TEXT,
  stage public.candidate_stage NOT NULL DEFAULT 'applied',
  source TEXT,
  offer_status TEXT,
  offered_ctc_paise BIGINT CHECK (offered_ctc_paise IS NULL OR offered_ctc_paise >= 0),
  expected_joining_date DATE,
  hired_profile_id UUID REFERENCES public.profiles(id),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id)
);

CREATE INDEX IF NOT EXISTS idx_candidates_opening_stage ON public.candidates(job_opening_id, stage);

CREATE TABLE IF NOT EXISTS public.interviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  interviewer_id UUID NOT NULL REFERENCES public.profiles(id),
  round_name TEXT NOT NULL DEFAULT 'Round 1',
  scheduled_at TIMESTAMPTZ NOT NULL,
  status public.meeting_status NOT NULL DEFAULT 'scheduled',
  rating INTEGER CHECK (rating IS NULL OR (rating >= 1 AND rating <= 5)),
  feedback TEXT,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id)
);

CREATE TABLE IF NOT EXISTS public.employee_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  document_type public.hr_document_type NOT NULL,
  title TEXT NOT NULL,
  r2_file_key TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0),
  verification_status public.document_verification_status NOT NULL DEFAULT 'pending',
  verified_by UUID REFERENCES public.profiles(id),
  verified_at TIMESTAMPTZ,
  expiry_date DATE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id)
);

CREATE INDEX IF NOT EXISTS idx_employee_docs_employee ON public.employee_documents(employee_id);

-- Strictly restricted HR private table (HR + Admin ONLY)
CREATE TABLE IF NOT EXISTS public.employee_private (
  employee_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  salary_ctc_paise BIGINT CHECK (salary_ctc_paise IS NULL OR salary_ctc_paise >= 0),
  bank_name TEXT,
  bank_account_last4 TEXT,
  bank_account_encrypted TEXT,
  ifsc_code TEXT,
  pan_number TEXT,
  aadhaar_last4 TEXT,
  emergency_contact_name TEXT,
  emergency_contact_relation TEXT,
  emergency_contact_phone TEXT,
  personal_address TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id)
);

CREATE TABLE IF NOT EXISTS public.joining_checklists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,
  label TEXT NOT NULL,
  is_completed BOOLEAN NOT NULL DEFAULT false,
  completed_by UUID REFERENCES public.profiles(id),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (employee_id, item_key)
);

-- ----------------------------------------------------------------------------
-- System: Files, Notifications, Outbox, Audit Log, Settings, Cron History
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_scope public.storage_bucket_scope NOT NULL DEFAULT 'private',
  r2_object_key TEXT NOT NULL UNIQUE,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
  checksum_sha256 TEXT,
  owner_id UUID NOT NULL REFERENCES public.profiles(id),
  entity_type TEXT NOT NULL,
  entity_id UUID,
  status TEXT NOT NULL DEFAULT 'pending_upload' CHECK (status IN ('pending_upload', 'verified', 'quarantined', 'deleted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id)
);

CREATE INDEX IF NOT EXISTS idx_files_entity ON public.files(entity_type, entity_id);

CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  entity_type TEXT,
  entity_id UUID,
  action_url TEXT,
  is_read BOOLEAN NOT NULL DEFAULT false,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient_unread ON public.notifications(recipient_id, is_read, created_at DESC);

CREATE TABLE IF NOT EXISTS public.notification_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT NOT NULL UNIQUE,
  recipient_email TEXT NOT NULL,
  recipient_user_id UUID REFERENCES public.profiles(id),
  template_name TEXT NOT NULL,
  subject TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status public.delivery_status NOT NULL DEFAULT 'pending',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  provider_message_id TEXT,
  next_retry_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_outbox_pending ON public.notification_outbox(status, next_retry_at) WHERE status IN ('pending', 'failed');

-- Append-only Audit Log
CREATE TABLE IF NOT EXISTS public.audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES public.profiles(id),
  actor_role public.app_role,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID,
  reason TEXT,
  before_data JSONB,
  after_data JSONB,
  ip_address TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_log_entity ON public.audit_log(entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_actor ON public.audit_log(actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_created_at ON public.audit_log(created_at DESC);

CREATE TABLE IF NOT EXISTS public.application_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  description TEXT,
  is_sensitive BOOLEAN NOT NULL DEFAULT false,
  updated_by UUID REFERENCES public.profiles(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.job_execution_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_name TEXT NOT NULL,
  run_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'skipped')),
  records_processed INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_job_history_name ON public.job_execution_history(job_name, started_at DESC);
