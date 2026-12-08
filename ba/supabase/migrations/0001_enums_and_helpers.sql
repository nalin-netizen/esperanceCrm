-- ============================================================================
-- Esperance Operating System (EOS V1.1)
-- Migration 0001: Extensions, Enums, Sequences & Code Generators
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- Domain Enums
-- ----------------------------------------------------------------------------

DO $$ BEGIN
  CREATE TYPE public.app_role AS ENUM (
    'admin',
    'ops_manager',
    'manager',
    'hr',
    'sdr',
    'bdm',
    'sales'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.employment_status AS ENUM (
    'invited',
    'active',
    'on_notice',
    'inactive',
    'exited'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.lead_status AS ENUM (
    'cold',
    'warm',
    'hot'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.client_status AS ENUM (
    'prospect',
    'active',
    'inactive',
    'lost'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.transfer_status AS ENUM (
    'pending_approval',
    'pending_acceptance',
    'accepted',
    'rejected',
    'cancelled'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.import_mode AS ENUM (
    'lead_import',
    'activity_import'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.import_status AS ENUM (
    'uploaded',
    'previewed',
    'processing',
    'completed',
    'failed'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.activity_type AS ENUM (
    'call',
    'email',
    'whatsapp',
    'meeting_scheduled',
    'meeting_held',
    'follow_up'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.call_outcome AS ENUM (
    'connected',
    'no_answer',
    'callback',
    'interested',
    'not_interested'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.meeting_status AS ENUM (
    'scheduled',
    'rescheduled',
    'completed',
    'cancelled',
    'no_show'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.deal_stage AS ENUM (
    'meeting_completed',
    'proposal_sent',
    'negotiation',
    'won',
    'lost'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.proposal_status AS ENUM (
    'draft',
    'sent',
    'accepted',
    'rejected'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.onboarding_status AS ENUM (
    'not_started',
    'in_progress',
    'awaiting_handover',
    'completed'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.daily_update_status AS ENUM (
    'not_submitted',
    'submitted_on_time',
    'submitted_late',
    'reviewed'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.rag_status AS ENUM (
    'red',
    'yellow',
    'green'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.kpi_period AS ENUM (
    'daily',
    'weekly',
    'monthly'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.candidate_stage AS ENUM (
    'applied',
    'screening',
    'interview',
    'offer',
    'joined',
    'rejected'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.job_opening_status AS ENUM (
    'draft',
    'open',
    'on_hold',
    'closed'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.hr_document_type AS ENUM (
    'aadhaar',
    'pan',
    'offer_letter',
    'employment_contract',
    'relieving_letter',
    'other'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.document_verification_status AS ENUM (
    'pending',
    'verified',
    'rejected',
    'expired'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.storage_bucket_scope AS ENUM (
    'private',
    'hr_confidential'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.delivery_status AS ENUM (
    'pending',
    'sent',
    'failed',
    'dead_letter'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ----------------------------------------------------------------------------
-- Human-Readable Code Sequences
-- ----------------------------------------------------------------------------

CREATE SEQUENCE IF NOT EXISTS public.lead_code_seq START 1;
CREATE SEQUENCE IF NOT EXISTS public.client_code_seq START 1;
CREATE SEQUENCE IF NOT EXISTS public.deal_code_seq START 1;
CREATE SEQUENCE IF NOT EXISTS public.employee_code_seq START 1;

CREATE OR REPLACE FUNCTION public.generate_lead_code()
RETURNS TEXT
LANGUAGE sql
AS $$
  SELECT 'ESP-L-' || LPAD(nextval('public.lead_code_seq')::TEXT, 6, '0');
$$;

CREATE OR REPLACE FUNCTION public.generate_client_code()
RETURNS TEXT
LANGUAGE sql
AS $$
  SELECT 'ESP-C-' || LPAD(nextval('public.client_code_seq')::TEXT, 6, '0');
$$;

CREATE OR REPLACE FUNCTION public.generate_deal_code()
RETURNS TEXT
LANGUAGE sql
AS $$
  SELECT 'ESP-D-' || LPAD(nextval('public.deal_code_seq')::TEXT, 6, '0');
$$;

CREATE OR REPLACE FUNCTION public.generate_employee_code()
RETURNS TEXT
LANGUAGE sql
AS $$
  SELECT 'ESP-E-' || LPAD(nextval('public.employee_code_seq')::TEXT, 4, '0');
$$;
