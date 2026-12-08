-- ============================================================================
-- Esperance Operating System (EOS V1.1)
-- Migration 0004: Triggers, Ownership Sync & Transactional RPC Functions
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Generic updated_at trigger
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tg_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  tbl TEXT;
  tables TEXT[] := ARRAY[
    'teams', 'profiles', 'user_invitations', 'lead_uploads', 'activity_uploads',
    'leads', 'clients', 'client_requirements', 'client_transfers', 'meetings',
    'activities', 'deals', 'proposals', 'services', 'client_services',
    'terms_templates', 'client_terms', 'working_calendars', 'daily_updates',
    'kpi_definitions', 'targets', 'job_openings', 'candidates', 'interviews',
    'employee_documents', 'employee_private', 'joining_checklists', 'files',
    'notification_outbox'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();',
      tbl, tbl
    );
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- Immutable Original Generator Attribution Guard
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tg_protect_original_generator()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.original_generator_id IS DISTINCT FROM OLD.original_generator_id THEN
    IF current_setting('eos.allow_admin_attribution_fix', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'original_generator_id is immutable and can only be corrected by an audited Admin action';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_leads_protect_generator ON public.leads;
CREATE TRIGGER trg_leads_protect_generator
  BEFORE UPDATE ON public.leads
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_protect_original_generator();

DROP TRIGGER IF EXISTS trg_clients_protect_generator ON public.clients;
CREATE TRIGGER trg_clients_protect_generator
  BEFORE UPDATE ON public.clients
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_protect_original_generator();

-- ----------------------------------------------------------------------------
-- Canonical Ownership Synchronization (leads -> clients)
-- Keeps clients.current_handler_id & team_id synchronized whenever lead
-- ownership updates, avoiding split-brain ownership.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tg_sync_lead_ownership_to_client()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.current_handler_id IS DISTINCT FROM OLD.current_handler_id
     OR NEW.team_id IS DISTINCT FROM OLD.team_id THEN
    UPDATE public.clients
    SET current_handler_id = NEW.current_handler_id,
        team_id = NEW.team_id,
        updated_at = now()
    WHERE lead_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_leads_sync_client_ownership ON public.leads;
CREATE TRIGGER trg_leads_sync_client_ownership
  AFTER UPDATE OF current_handler_id, team_id ON public.leads
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_sync_lead_ownership_to_client();

-- ----------------------------------------------------------------------------
-- Append-only Audit Log Protection
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tg_audit_log_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only; UPDATE and DELETE operations are prohibited';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_log_no_update ON public.audit_log;
CREATE TRIGGER trg_audit_log_no_update
  BEFORE UPDATE OR DELETE ON public.audit_log
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_audit_log_immutable();

-- ----------------------------------------------------------------------------
-- Transactional RPC: Accept Client Transfer (with row lock & audit trail)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.rpc_accept_client_transfer(
  p_transfer_id UUID,
  p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_transfer public.client_transfers%ROWTYPE;
  v_lead public.leads%ROWTYPE;
  v_recipient public.profiles%ROWTYPE;
  v_actor public.profiles%ROWTYPE;
  v_prev_handler UUID;
  v_prev_team UUID;
  v_new_team UUID;
BEGIN
  SELECT * INTO v_actor FROM public.profiles WHERE id = p_actor_id;
  IF NOT FOUND OR v_actor.employment_status NOT IN ('active', 'on_notice') THEN
    RAISE EXCEPTION 'Actor account is not active';
  END IF;

  -- Lock transfer row first
  SELECT * INTO v_transfer
  FROM public.client_transfers
  WHERE id = p_transfer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transfer record not found';
  END IF;

  IF v_transfer.status <> 'pending_acceptance' THEN
    RAISE EXCEPTION 'Transfer is in status %, expected pending_acceptance', v_transfer.status;
  END IF;

  IF v_transfer.to_handler_id <> p_actor_id AND v_actor.role NOT IN ('admin', 'ops_manager') THEN
    RAISE EXCEPTION 'Only the requested recipient or Admin/Ops Manager can accept this transfer';
  END IF;

  -- Lock lead row
  SELECT * INTO v_lead
  FROM public.leads
  WHERE id = v_transfer.lead_id
  FOR UPDATE;

  IF v_lead.current_handler_id <> v_transfer.from_handler_id THEN
    RAISE EXCEPTION 'Lead ownership changed concurrently; transfer is no longer valid';
  END IF;

  SELECT * INTO v_recipient FROM public.profiles WHERE id = v_transfer.to_handler_id;
  IF NOT FOUND OR v_recipient.employment_status NOT IN ('active', 'on_notice') THEN
    RAISE EXCEPTION 'Recipient account is not active';
  END IF;

  IF v_recipient.role NOT IN ('manager', 'bdm', 'sales', 'ops_manager', 'admin') THEN
    RAISE EXCEPTION 'Recipient role % is not eligible to receive client ownership', v_recipient.role;
  END IF;

  v_prev_handler := v_lead.current_handler_id;
  v_prev_team := v_lead.team_id;
  v_new_team := COALESCE(v_transfer.to_team_id, v_recipient.team_id, v_lead.team_id);

  -- Update canonical lead ownership (trigger atomically syncs clients)
  UPDATE public.leads
  SET current_handler_id = v_transfer.to_handler_id,
      team_id = v_new_team,
      updated_at = now()
  WHERE id = v_lead.id;

  -- Update transfer status
  UPDATE public.client_transfers
  SET status = 'accepted',
      accepted_by = p_actor_id,
      accepted_at = now(),
      updated_at = now()
  WHERE id = v_transfer.id;

  -- Record assignment history
  INSERT INTO public.lead_assignments (
    lead_id, client_id, previous_handler_id, new_handler_id,
    previous_team_id, new_team_id, transfer_id, assigned_by,
    assignment_reason, is_override, created_by
  ) VALUES (
    v_lead.id, v_transfer.client_id, v_prev_handler, v_transfer.to_handler_id,
    v_prev_team, v_new_team, v_transfer.id, p_actor_id,
    v_transfer.reason, v_transfer.is_admin_override, p_actor_id
  );

  -- Record immutable audit entry
  INSERT INTO public.audit_log (
    actor_id, actor_role, action, entity_type, entity_id, reason, before_data, after_data
  ) VALUES (
    p_actor_id,
    v_actor.role,
    'transfer.accepted',
    'client_transfer',
    v_transfer.id,
    v_transfer.reason,
    jsonb_build_object('current_handler_id', v_prev_handler, 'team_id', v_prev_team, 'status', v_transfer.status),
    jsonb_build_object('current_handler_id', v_transfer.to_handler_id, 'team_id', v_new_team, 'status', 'accepted')
  );

  RETURN jsonb_build_object(
    'transfer_id', v_transfer.id,
    'lead_id', v_lead.id,
    'client_id', v_transfer.client_id,
    'new_handler_id', v_transfer.to_handler_id,
    'new_team_id', v_new_team
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- Transactional RPC: Final Client Onboarding Activation (no duplicate client)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.rpc_activate_client_onboarding(
  p_client_id UUID,
  p_deal_id UUID,
  p_actor_id UUID,
  p_gstin TEXT,
  p_billing_address TEXT,
  p_delivery_contact_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_client public.clients%ROWTYPE;
  v_deal public.deals%ROWTYPE;
  v_actor public.profiles%ROWTYPE;
  v_service_count INTEGER;
  v_terms_count INTEGER;
BEGIN
  SELECT * INTO v_actor FROM public.profiles WHERE id = p_actor_id;
  IF NOT FOUND OR v_actor.employment_status NOT IN ('active', 'on_notice') THEN
    RAISE EXCEPTION 'Actor account is not active';
  END IF;

  IF v_actor.role NOT IN ('admin', 'ops_manager', 'bdm', 'sales', 'manager') THEN
    RAISE EXCEPTION 'Role % is not authorized to finalize client onboarding', v_actor.role;
  END IF;

  SELECT * INTO v_client FROM public.clients WHERE id = p_client_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client record not found';
  END IF;

  IF v_client.status = 'active' AND v_client.onboarding_status IN ('awaiting_handover', 'completed') THEN
    RAISE EXCEPTION 'Client % is already commercially activated', v_client.client_code;
  END IF;

  SELECT * INTO v_deal FROM public.deals WHERE id = p_deal_id FOR UPDATE;
  IF NOT FOUND OR v_deal.client_id <> p_client_id THEN
    RAISE EXCEPTION 'Deal does not belong to client';
  END IF;

  IF v_deal.stage <> 'won' THEN
    RAISE EXCEPTION 'Final onboarding requires a Won deal (current stage: %)', v_deal.stage;
  END IF;

  SELECT COUNT(*) INTO v_service_count
  FROM public.client_services
  WHERE client_id = p_client_id AND deal_id = p_deal_id;
  IF v_service_count = 0 THEN
    RAISE EXCEPTION 'At least one standard or custom service must be confirmed before activation';
  END IF;

  SELECT COUNT(*) INTO v_terms_count
  FROM public.client_terms
  WHERE client_id = p_client_id AND deal_id = p_deal_id;
  IF v_terms_count = 0 THEN
    RAISE EXCEPTION 'Terms acceptance must be recorded before client activation';
  END IF;

  UPDATE public.clients
  SET status = 'active',
      onboarding_status = 'awaiting_handover',
      gstin = COALESCE(NULLIF(trim(p_gstin), ''), gstin),
      billing_address = COALESCE(NULLIF(trim(p_billing_address), ''), billing_address),
      onboarded_by = p_actor_id,
      onboarded_at = now(),
      delivery_contact_id = p_delivery_contact_id,
      updated_at = now()
  WHERE id = p_client_id;

  INSERT INTO public.audit_log (
    actor_id, actor_role, action, entity_type, entity_id,
    before_data, after_data
  ) VALUES (
    p_actor_id,
    v_actor.role,
    'client.onboarding_activated',
    'client',
    p_client_id,
    jsonb_build_object('status', v_client.status, 'onboarding_status', v_client.onboarding_status),
    jsonb_build_object('status', 'active', 'onboarding_status', 'awaiting_handover', 'deal_id', p_deal_id)
  );

  RETURN jsonb_build_object(
    'client_id', p_client_id,
    'client_code', v_client.client_code,
    'status', 'active',
    'onboarding_status', 'awaiting_handover'
  );
END;
$$;
