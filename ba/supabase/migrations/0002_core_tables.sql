-- ============================================================================
-- Esperance Operating System (EOS V1.1)
-- Migration 0002: People, Leads, Clients, Transfers, Imports & Activities
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Teams & Profiles
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.teams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL UNIQUE,
  description TEXT,
  manager_id UUID, -- FK added after profiles exists
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID
);

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY, -- matches auth.users(id)
  employee_code TEXT NOT NULL UNIQUE DEFAULT public.generate_employee_code(),
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT,
  designation TEXT,
  role public.app_role NOT NULL,
  team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  reporting_manager_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  employment_status public.employment_status NOT NULL DEFAULT 'invited',
  joining_date DATE,
  exit_date DATE,
  avatar_file_key TEXT,
  invited_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  activated_at TIMESTAMPTZ,
  deactivated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID,
  CONSTRAINT chk_profiles_reporting_not_self CHECK (reporting_manager_id IS NULL OR reporting_manager_id <> id),
  CONSTRAINT chk_profiles_exit_after_join CHECK (exit_date IS NULL OR joining_date IS NULL OR exit_date >= joining_date)
);

ALTER TABLE public.teams
  DROP CONSTRAINT IF EXISTS fk_teams_manager;
ALTER TABLE public.teams
  ADD CONSTRAINT fk_teams_manager
  FOREIGN KEY (manager_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_team_id ON public.profiles(team_id);
CREATE INDEX IF NOT EXISTS idx_profiles_reporting_manager ON public.profiles(reporting_manager_id);
CREATE INDEX IF NOT EXISTS idx_profiles_status ON public.profiles(employment_status);

-- Invite-only onboarding tokens (public self-registration is prohibited)
CREATE TABLE IF NOT EXISTS public.user_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  full_name TEXT NOT NULL,
  intended_role public.app_role NOT NULL,
  team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  reporting_manager_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  token_hash TEXT NOT NULL UNIQUE,
  invited_by UUID NOT NULL REFERENCES public.profiles(id),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id)
);

CREATE INDEX IF NOT EXISTS idx_user_invitations_email ON public.user_invitations(lower(email));

-- ----------------------------------------------------------------------------
-- Import Batches (Lead & Work Activity)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.lead_uploads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  uploader_id UUID NOT NULL REFERENCES public.profiles(id),
  r2_file_key TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0),
  mime_type TEXT NOT NULL,
  status public.import_status NOT NULL DEFAULT 'uploaded',
  idempotency_key TEXT UNIQUE,
  column_mapping JSONB NOT NULL DEFAULT '{}'::jsonb,
  total_rows INTEGER NOT NULL DEFAULT 0 CHECK (total_rows >= 0),
  valid_rows INTEGER NOT NULL DEFAULT 0 CHECK (valid_rows >= 0),
  added_rows INTEGER NOT NULL DEFAULT 0 CHECK (added_rows >= 0),
  duplicate_rows INTEGER NOT NULL DEFAULT 0 CHECK (duplicate_rows >= 0),
  failed_rows INTEGER NOT NULL DEFAULT 0 CHECK (failed_rows >= 0),
  updated_rows INTEGER NOT NULL DEFAULT 0 CHECK (updated_rows >= 0),
  duration_ms INTEGER CHECK (duration_ms IS NULL OR duration_ms >= 0),
  error_report_key TEXT,
  error_summary JSONB NOT NULL DEFAULT '[]'::jsonb,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id)
);

CREATE INDEX IF NOT EXISTS idx_lead_uploads_uploader ON public.lead_uploads(uploader_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.activity_uploads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  uploader_id UUID NOT NULL REFERENCES public.profiles(id),
  r2_file_key TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0),
  mime_type TEXT NOT NULL,
  import_mode public.import_mode NOT NULL DEFAULT 'activity_import',
  status public.import_status NOT NULL DEFAULT 'uploaded',
  idempotency_key TEXT NOT NULL UNIQUE,
  column_mapping JSONB NOT NULL DEFAULT '{}'::jsonb,
  total_rows INTEGER NOT NULL DEFAULT 0 CHECK (total_rows >= 0),
  valid_rows INTEGER NOT NULL DEFAULT 0 CHECK (valid_rows >= 0),
  added_rows INTEGER NOT NULL DEFAULT 0 CHECK (added_rows >= 0),
  duplicate_rows INTEGER NOT NULL DEFAULT 0 CHECK (duplicate_rows >= 0),
  failed_rows INTEGER NOT NULL DEFAULT 0 CHECK (failed_rows >= 0),
  updated_rows INTEGER NOT NULL DEFAULT 0 CHECK (updated_rows >= 0),
  duration_ms INTEGER CHECK (duration_ms IS NULL OR duration_ms >= 0),
  error_report_key TEXT,
  error_summary JSONB NOT NULL DEFAULT '[]'::jsonb,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id)
);

CREATE INDEX IF NOT EXISTS idx_activity_uploads_uploader ON public.activity_uploads(uploader_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.import_staging_rows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  upload_kind TEXT NOT NULL CHECK (upload_kind IN ('lead', 'activity')),
  upload_id UUID NOT NULL,
  row_number INTEGER NOT NULL CHECK (row_number > 0),
  raw_payload JSONB NOT NULL,
  normalized_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  duplicate_fingerprint TEXT,
  validation_status TEXT NOT NULL CHECK (validation_status IN ('valid', 'duplicate', 'failed')),
  error_messages TEXT[] NOT NULL DEFAULT '{}',
  committed_record_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (upload_kind, upload_id, row_number)
);

CREATE INDEX IF NOT EXISTS idx_import_staging_lookup ON public.import_staging_rows(upload_kind, upload_id, validation_status);

-- ----------------------------------------------------------------------------
-- Leads & Canonical Ownership
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_code TEXT NOT NULL UNIQUE DEFAULT public.generate_lead_code(),
  company_name TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  designation TEXT,
  phone TEXT,
  normalized_phone TEXT,
  email TEXT,
  normalized_email TEXT,
  website TEXT,
  industry TEXT,
  city TEXT,
  country TEXT DEFAULT 'India',
  lead_source TEXT NOT NULL DEFAULT 'manual',
  status public.lead_status NOT NULL DEFAULT 'cold',
  interested BOOLEAN NOT NULL DEFAULT false,
  original_generator_id UUID NOT NULL REFERENCES public.profiles(id),
  current_handler_id UUID NOT NULL REFERENCES public.profiles(id),
  team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  last_contacted_at TIMESTAMPTZ,
  next_follow_up_at TIMESTAMPTZ,
  notes TEXT,
  upload_batch_id UUID REFERENCES public.lead_uploads(id) ON DELETE SET NULL,
  duplicate_fingerprint TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id),
  CONSTRAINT chk_leads_contact_present CHECK (phone IS NOT NULL OR email IS NOT NULL),
  CONSTRAINT chk_leads_interested_is_hot CHECK (interested = false OR status = 'hot')
);

CREATE INDEX IF NOT EXISTS idx_leads_current_handler ON public.leads(current_handler_id);
CREATE INDEX IF NOT EXISTS idx_leads_original_generator ON public.leads(original_generator_id);
CREATE INDEX IF NOT EXISTS idx_leads_team_id ON public.leads(team_id);
CREATE INDEX IF NOT EXISTS idx_leads_status_interested ON public.leads(status, interested);
CREATE INDEX IF NOT EXISTS idx_leads_next_follow_up ON public.leads(next_follow_up_at) WHERE next_follow_up_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_leads_norm_phone ON public.leads(normalized_phone) WHERE normalized_phone IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_leads_norm_email ON public.leads(normalized_email) WHERE normalized_email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_leads_fingerprint ON public.leads(duplicate_fingerprint) WHERE duplicate_fingerprint IS NOT NULL;

-- ----------------------------------------------------------------------------
-- Clients & Requirements
-- Note: clients.lead_id is UNIQUE NOT NULL to guarantee one client per lead.
-- current_handler_id & team_id are canonically owned on leads and kept in
-- atomic sync on clients via trigger/transaction.
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.clients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_code TEXT NOT NULL UNIQUE DEFAULT public.generate_client_code(),
  lead_id UUID NOT NULL UNIQUE REFERENCES public.leads(id),
  original_generator_id UUID NOT NULL REFERENCES public.profiles(id),
  current_handler_id UUID NOT NULL REFERENCES public.profiles(id),
  team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  company_name TEXT NOT NULL,
  primary_contact_name TEXT NOT NULL,
  primary_contact_phone TEXT,
  primary_contact_email TEXT,
  website TEXT,
  industry TEXT,
  city TEXT,
  country TEXT DEFAULT 'India',
  gstin TEXT,
  billing_address TEXT,
  status public.client_status NOT NULL DEFAULT 'prospect',
  onboarding_status public.onboarding_status NOT NULL DEFAULT 'not_started',
  onboarded_by UUID REFERENCES public.profiles(id),
  onboarded_at TIMESTAMPTZ,
  delivery_contact_id UUID REFERENCES public.profiles(id),
  delivery_acknowledged_by UUID REFERENCES public.profiles(id),
  delivery_acknowledged_at TIMESTAMPTZ,
  delivery_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id)
);

CREATE INDEX IF NOT EXISTS idx_clients_current_handler ON public.clients(current_handler_id);
CREATE INDEX IF NOT EXISTS idx_clients_original_generator ON public.clients(original_generator_id);
CREATE INDEX IF NOT EXISTS idx_clients_team_id ON public.clients(team_id);
CREATE INDEX IF NOT EXISTS idx_clients_status ON public.clients(status, onboarding_status);

CREATE TABLE IF NOT EXISTS public.client_requirements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  interested_services TEXT[] NOT NULL DEFAULT '{}',
  business_objectives TEXT,
  scope_summary TEXT NOT NULL,
  budget_paise BIGINT CHECK (budget_paise IS NULL OR budget_paise >= 0),
  expected_timeline TEXT,
  notes TEXT,
  captured_by UUID NOT NULL REFERENCES public.profiles(id),
  captured_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id)
);

CREATE INDEX IF NOT EXISTS idx_client_requirements_client ON public.client_requirements(client_id, captured_at DESC);

-- ----------------------------------------------------------------------------
-- Client Transfers & Assignment History
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.client_transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES public.leads(id),
  client_id UUID REFERENCES public.clients(id),
  from_handler_id UUID NOT NULL REFERENCES public.profiles(id),
  to_handler_id UUID NOT NULL REFERENCES public.profiles(id),
  to_team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  initiated_by UUID NOT NULL REFERENCES public.profiles(id),
  approved_by UUID REFERENCES public.profiles(id),
  accepted_by UUID REFERENCES public.profiles(id),
  rejected_by UUID REFERENCES public.profiles(id),
  cancelled_by UUID REFERENCES public.profiles(id),
  status public.transfer_status NOT NULL DEFAULT 'pending_approval',
  requires_approval BOOLEAN NOT NULL DEFAULT true,
  is_admin_override BOOLEAN NOT NULL DEFAULT false,
  override_reason TEXT,
  reason TEXT NOT NULL,
  requirement_summary TEXT,
  pending_tasks TEXT,
  follow_up_at TIMESTAMPTZ,
  handover_notes TEXT,
  supporting_file_ids UUID[] NOT NULL DEFAULT '{}',
  rejection_reason TEXT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  rejected_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id),
  CONSTRAINT chk_transfer_different_handlers CHECK (from_handler_id <> to_handler_id)
);

-- Enforce strictly one active pending transfer per lead/client
CREATE UNIQUE INDEX IF NOT EXISTS uq_transfers_one_pending_lead
  ON public.client_transfers(lead_id)
  WHERE status IN ('pending_approval', 'pending_acceptance');

CREATE UNIQUE INDEX IF NOT EXISTS uq_transfers_one_pending_client
  ON public.client_transfers(client_id)
  WHERE client_id IS NOT NULL AND status IN ('pending_approval', 'pending_acceptance');

CREATE INDEX IF NOT EXISTS idx_transfers_status ON public.client_transfers(status, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_transfers_to_handler ON public.client_transfers(to_handler_id, status);
CREATE INDEX IF NOT EXISTS idx_transfers_from_handler ON public.client_transfers(from_handler_id, status);

CREATE TABLE IF NOT EXISTS public.lead_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  previous_handler_id UUID REFERENCES public.profiles(id),
  new_handler_id UUID NOT NULL REFERENCES public.profiles(id),
  previous_team_id UUID REFERENCES public.teams(id),
  new_team_id UUID REFERENCES public.teams(id),
  transfer_id UUID REFERENCES public.client_transfers(id) ON DELETE SET NULL,
  assigned_by UUID NOT NULL REFERENCES public.profiles(id),
  assignment_reason TEXT,
  is_override BOOLEAN NOT NULL DEFAULT false,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id)
);

CREATE INDEX IF NOT EXISTS idx_lead_assignments_lead ON public.lead_assignments(lead_id, assigned_at DESC);

-- ----------------------------------------------------------------------------
-- Meetings & Activities
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.meetings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  organizer_id UUID NOT NULL REFERENCES public.profiles(id),
  attendee_ids UUID[] NOT NULL DEFAULT '{}',
  title TEXT NOT NULL,
  scheduled_at TIMESTAMPTZ NOT NULL,
  duration_minutes INTEGER CHECK (duration_minutes IS NULL OR duration_minutes > 0),
  location_or_link TEXT,
  status public.meeting_status NOT NULL DEFAULT 'scheduled',
  external_meeting_ref TEXT UNIQUE,
  outcome_notes TEXT,
  completed_at TIMESTAMPTZ,
  cancelled_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id)
);

CREATE INDEX IF NOT EXISTS idx_meetings_organizer ON public.meetings(organizer_id, scheduled_at DESC);
CREATE INDEX IF NOT EXISTS idx_meetings_lead ON public.meetings(lead_id, scheduled_at DESC);
CREATE INDEX IF NOT EXISTS idx_meetings_client ON public.meetings(client_id) WHERE client_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  meeting_id UUID REFERENCES public.meetings(id) ON DELETE SET NULL,
  performer_id UUID NOT NULL REFERENCES public.profiles(id),
  activity_type public.activity_type NOT NULL,
  call_outcome public.call_outcome,
  duration_seconds INTEGER CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  work_at TIMESTAMPTZ NOT NULL,
  scheduled_follow_up_at TIMESTAMPTZ,
  notes TEXT,
  upload_batch_id UUID REFERENCES public.activity_uploads(id) ON DELETE SET NULL,
  external_activity_ref TEXT,
  duplicate_fingerprint TEXT NOT NULL,
  is_corrected BOOLEAN NOT NULL DEFAULT false,
  correction_reason TEXT,
  corrected_by UUID REFERENCES public.profiles(id),
  corrected_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id),
  CONSTRAINT chk_activities_call_outcome CHECK (
    activity_type <> 'call' OR call_outcome IS NOT NULL
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_activities_external_ref
  ON public.activities(external_activity_ref)
  WHERE external_activity_ref IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_activities_fingerprint
  ON public.activities(duplicate_fingerprint);

CREATE INDEX IF NOT EXISTS idx_activities_performer_work_at ON public.activities(performer_id, work_at DESC);
CREATE INDEX IF NOT EXISTS idx_activities_lead_work_at ON public.activities(lead_id, work_at DESC);
CREATE INDEX IF NOT EXISTS idx_activities_client_work_at ON public.activities(client_id, work_at DESC) WHERE client_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_activities_batch ON public.activities(upload_batch_id) WHERE upload_batch_id IS NOT NULL;
