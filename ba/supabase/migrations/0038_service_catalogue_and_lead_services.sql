-- 0038 — Dynamic service catalogue and lead service requirements (2026-12-11)
--
-- Extends the existing public.services table (0003) instead of creating a
-- second catalogue. Adds categories, deliverables, effective-dated pricing and
-- per-lead service requirements with change history.
--
-- Production had 0 services, 0 client_services and 0 deals when this was
-- written, so the base_price_paise NOT NULL relaxation touches no data.
-- The starter categories/services from the business spec are inserted
-- INACTIVE and without prices: management activates what it approves.
-- No historical lead gets a service it never had.

-- 1. Categories ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.service_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  description TEXT CHECK (description IS NULL OR length(description) <= 500),
  display_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  archived_at TIMESTAMPTZ NULL,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_service_categories_name ON public.service_categories (lower(btrim(name)));

-- 2. Services: extend the existing table ----------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.service_code_seq;

ALTER TABLE public.services
  ALTER COLUMN base_price_paise DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS category_id UUID REFERENCES public.service_categories(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS parent_service_id UUID REFERENCES public.services(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS details TEXT,
  ADD COLUMN IF NOT EXISTS service_type TEXT,
  ADD COLUMN IF NOT EXISTS billing_model TEXT,
  ADD COLUMN IF NOT EXISTS estimated_duration_days INTEGER CHECK (estimated_duration_days IS NULL OR estimated_duration_days BETWEEN 1 AND 3650),
  ADD COLUMN IF NOT EXISTS department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS default_manager_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS display_order INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.services ALTER COLUMN code SET DEFAULT ('SRV-' || lpad(nextval('public.service_code_seq')::text, 4, '0'));

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_billing_model_ck') THEN
    ALTER TABLE public.services ADD CONSTRAINT services_billing_model_ck CHECK (
      billing_model IS NULL OR billing_model IN
        ('one_time', 'monthly_retainer', 'annual_retainer', 'hourly', 'per_deliverable', 'milestone', 'custom_quote'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_not_own_parent_ck') THEN
    ALTER TABLE public.services ADD CONSTRAINT services_not_own_parent_ck CHECK (parent_service_id IS NULL OR parent_service_id <> id);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_services_name_per_category
  ON public.services (coalesce(category_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(btrim(name)));
CREATE INDEX IF NOT EXISTS idx_services_category ON public.services (category_id, display_order);

-- 3. Deliverables (package contents) ---------------------------------------------
CREATE TABLE IF NOT EXISTS public.service_deliverables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL REFERENCES public.services(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 160),
  description TEXT CHECK (description IS NULL OR length(description) <= 1000),
  default_quantity NUMERIC(10, 2) CHECK (default_quantity IS NULL OR default_quantity > 0),
  unit TEXT CHECK (unit IS NULL OR length(unit) <= 40),
  display_order INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_service_deliverables_service ON public.service_deliverables (service_id, display_order);

-- 4. Effective-dated pricing (catalogue guidance, never a client quotation) --------
CREATE TABLE IF NOT EXISTS public.service_pricing_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL REFERENCES public.services(id) ON DELETE CASCADE,
  billing_model TEXT NOT NULL CHECK (billing_model IN
    ('one_time', 'monthly_retainer', 'annual_retainer', 'hourly', 'per_deliverable', 'milestone', 'custom_quote')),
  base_price_paise BIGINT CHECK (base_price_paise IS NULL OR base_price_paise >= 0),
  minimum_value_paise BIGINT CHECK (minimum_value_paise IS NULL OR minimum_value_paise >= 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency ~ '^[A-Z]{3}$'),
  tax_note TEXT CHECK (tax_note IS NULL OR length(tax_note) <= 200),
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  version INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (service_id, version)
);
CREATE INDEX IF NOT EXISTS idx_service_pricing_current ON public.service_pricing_versions (service_id, effective_from DESC, version DESC);

-- 5. Lead service requirements ---------------------------------------------------
ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS service_requirements_status TEXT NOT NULL DEFAULT 'not_confirmed';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_service_requirements_status_ck') THEN
    ALTER TABLE public.leads ADD CONSTRAINT leads_service_requirements_status_ck
      CHECK (service_requirements_status IN ('not_confirmed', 'partially_confirmed', 'confirmed'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.lead_services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  service_id UUID REFERENCES public.services(id) ON DELETE RESTRICT,
  other_description TEXT CHECK (other_description IS NULL OR length(btrim(other_description)) BETWEEN 3 AND 300),
  is_primary BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'interested' CHECK (status IN
    ('interested', 'requirement_pending', 'requirement_confirmed', 'under_discussion',
     'quotation_requested', 'proposed', 'accepted', 'declined')),
  requirements TEXT CHECK (requirements IS NULL OR length(requirements) <= 4000),
  objectives TEXT CHECK (objectives IS NULL OR length(objectives) <= 2000),
  budget_paise BIGINT CHECK (budget_paise IS NULL OR budget_paise >= 0),
  expected_timeline TEXT CHECK (expected_timeline IS NULL OR length(expected_timeline) <= 120),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- A catalogue service, or an "Other" requirement described in words; never neither.
  CONSTRAINT lead_services_service_or_other_ck CHECK ((service_id IS NOT NULL) <> (other_description IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_lead_services_service ON public.lead_services (lead_id, service_id) WHERE service_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_lead_services_primary ON public.lead_services (lead_id) WHERE is_primary;
CREATE INDEX IF NOT EXISTS idx_lead_services_service ON public.lead_services (service_id, lead_id);

-- Append-only history, written by trigger so no client can skip it.
CREATE TABLE IF NOT EXISTS public.lead_service_history (
  id BIGSERIAL PRIMARY KEY,
  lead_id UUID NOT NULL,
  lead_service_id UUID NOT NULL,
  service_id UUID NULL,
  change_type TEXT NOT NULL CHECK (change_type IN ('added', 'updated', 'removed')),
  before_data JSONB NULL,
  after_data JSONB NULL,
  changed_by UUID NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lead_service_history_lead ON public.lead_service_history (lead_id, changed_at DESC);

CREATE OR REPLACE FUNCTION public.tg_lead_services_history()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.lead_service_history (lead_id, lead_service_id, service_id, change_type, after_data, changed_by)
    VALUES (NEW.lead_id, NEW.id, NEW.service_id, 'added', to_jsonb(NEW), auth.uid());
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
    INSERT INTO public.lead_service_history (lead_id, lead_service_id, service_id, change_type, before_data, after_data, changed_by)
    VALUES (NEW.lead_id, NEW.id, NEW.service_id, 'updated', to_jsonb(OLD), to_jsonb(NEW), auth.uid());
    RETURN NEW;
  ELSE
    INSERT INTO public.lead_service_history (lead_id, lead_service_id, service_id, change_type, before_data, changed_by)
    VALUES (OLD.lead_id, OLD.id, OLD.service_id, 'removed', to_jsonb(OLD), auth.uid());
    RETURN OLD;
  END IF;
END;
$$;

DROP TRIGGER IF EXISTS trg_lead_services_history ON public.lead_services;
CREATE TRIGGER trg_lead_services_history
  BEFORE INSERT OR UPDATE OR DELETE ON public.lead_services
  FOR EACH ROW EXECUTE FUNCTION public.tg_lead_services_history();

CREATE OR REPLACE FUNCTION public.tg_lead_service_history_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'Lead service history is append-only.' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_lead_service_history_immutable ON public.lead_service_history;
CREATE TRIGGER trg_lead_service_history_immutable
  BEFORE UPDATE OR DELETE ON public.lead_service_history
  FOR EACH ROW EXECUTE FUNCTION public.tg_lead_service_history_immutable();

-- 6. Row security ---------------------------------------------------------------------
ALTER TABLE public.service_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_deliverables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_pricing_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_service_history ENABLE ROW LEVEL SECURITY;

-- Catalogue structure is not confidential: every active employee may read it.
DROP POLICY IF EXISTS service_categories_select ON public.service_categories;
CREATE POLICY service_categories_select ON public.service_categories FOR SELECT TO authenticated
  USING ((SELECT public.app_is_active()));
DROP POLICY IF EXISTS service_categories_admin ON public.service_categories;
CREATE POLICY service_categories_admin ON public.service_categories FOR ALL TO authenticated
  USING ((SELECT public.app_is_active()) AND (SELECT public.app_role()) = 'admin')
  WITH CHECK ((SELECT public.app_is_active()) AND (SELECT public.app_role()) = 'admin');

DROP POLICY IF EXISTS service_deliverables_select ON public.service_deliverables;
CREATE POLICY service_deliverables_select ON public.service_deliverables FOR SELECT TO authenticated
  USING ((SELECT public.app_is_active()));
DROP POLICY IF EXISTS service_deliverables_admin ON public.service_deliverables;
CREATE POLICY service_deliverables_admin ON public.service_deliverables FOR ALL TO authenticated
  USING ((SELECT public.app_is_active()) AND (SELECT public.app_role()) = 'admin')
  WITH CHECK ((SELECT public.app_is_active()) AND (SELECT public.app_role()) = 'admin');

-- Catalogue prices: only people allowed to see commercial values (and Admin).
DROP POLICY IF EXISTS service_pricing_select ON public.service_pricing_versions;
CREATE POLICY service_pricing_select ON public.service_pricing_versions FOR SELECT TO authenticated
  USING (
    (SELECT public.app_is_active())
    AND ((SELECT public.app_role()) = 'admin' OR (SELECT public.app_effective_scope('client:read_commercial')) <> 'none')
  );
DROP POLICY IF EXISTS service_pricing_admin_insert ON public.service_pricing_versions;
CREATE POLICY service_pricing_admin_insert ON public.service_pricing_versions FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.app_is_active()) AND (SELECT public.app_role()) = 'admin');
-- Price versions are never edited or deleted (no UPDATE/DELETE policy).

-- Lead services follow the lead.
DROP POLICY IF EXISTS lead_services_select ON public.lead_services;
CREATE POLICY lead_services_select ON public.lead_services FOR SELECT TO authenticated
  USING ((SELECT public.app_is_active()) AND public.can_access_lead(lead_id));
DROP POLICY IF EXISTS lead_services_write ON public.lead_services;
CREATE POLICY lead_services_write ON public.lead_services FOR ALL TO authenticated
  USING ((SELECT public.app_is_active()) AND public.can_access_lead(lead_id))
  WITH CHECK ((SELECT public.app_is_active()) AND public.can_access_lead(lead_id));

DROP POLICY IF EXISTS lead_service_history_select ON public.lead_service_history;
CREATE POLICY lead_service_history_select ON public.lead_service_history FOR SELECT TO authenticated
  USING ((SELECT public.app_is_active()) AND public.can_access_lead(lead_id));

REVOKE ALL ON public.service_categories, public.service_deliverables, public.service_pricing_versions,
  public.lead_services, public.lead_service_history FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.lead_service_history FROM authenticated;
REVOKE UPDATE, DELETE, TRUNCATE ON public.service_pricing_versions FROM authenticated;
REVOKE ALL ON FUNCTION public.tg_lead_services_history() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_lead_service_history_immutable() FROM PUBLIC, anon, authenticated;

-- 7. Starter catalogue for management review (INACTIVE, no prices) -------------------
INSERT INTO public.service_categories (name, display_order) VALUES
  ('Business Consulting', 1), ('Branding', 2), ('Website and Technology', 3), ('Digital Marketing', 4),
  ('Creative and Design', 5), ('Business Automation', 6), ('Research and Strategy', 7)
ON CONFLICT DO NOTHING;

INSERT INTO public.services (name, category_id, display_order, is_active, is_standard, description)
SELECT s.name, c.id, s.ord, false, true, 'Starter entry for management review.'
FROM (VALUES
  ('Business Consulting', 'Business Consulting', 1), ('Business Consulting', 'Brand Consulting', 2),
  ('Business Consulting', 'Digital Transformation', 3), ('Business Consulting', 'Business Strategy', 4),
  ('Branding', 'Brand Strategy', 1), ('Branding', 'Brand Identity', 2), ('Branding', 'Brand Positioning', 3),
  ('Branding', 'Brand Audit', 4), ('Branding', 'Brand Guidelines', 5),
  ('Website and Technology', 'Website Development', 1), ('Website and Technology', 'E-commerce Website Development', 2),
  ('Website and Technology', 'Website Redesign', 3), ('Website and Technology', 'Website Maintenance', 4),
  ('Website and Technology', 'Software Development', 5), ('Website and Technology', 'Mobile Application Development', 6),
  ('Website and Technology', 'CRM Development', 7), ('Website and Technology', 'ERP Development', 8),
  ('Website and Technology', 'Technical Consulting', 9),
  ('Digital Marketing', 'Social Media Management', 1), ('Digital Marketing', 'Performance Marketing', 2),
  ('Digital Marketing', 'Search Engine Optimization', 3), ('Digital Marketing', 'Generative Engine Optimization', 4),
  ('Digital Marketing', 'Lead Generation', 5), ('Digital Marketing', 'Paid Advertising', 6),
  ('Digital Marketing', 'Email Marketing', 7), ('Digital Marketing', 'Digital Marketing Strategy', 8),
  ('Creative and Design', 'UI/UX Design', 1), ('Creative and Design', 'Graphic Design', 2),
  ('Creative and Design', 'Content Creation', 3), ('Creative and Design', 'Copywriting', 4),
  ('Creative and Design', 'Video Production', 5), ('Creative and Design', 'Motion Graphics', 6),
  ('Creative and Design', 'Social Media Creatives', 7),
  ('Business Automation', 'Workflow Automation', 1), ('Business Automation', 'AI Integration', 2),
  ('Business Automation', 'Business Process Automation', 3), ('Business Automation', 'CRM Automation', 4),
  ('Research and Strategy', 'Market Research', 1), ('Research and Strategy', 'Competitor Analysis', 2),
  ('Research and Strategy', 'Digital Audit', 3), ('Research and Strategy', 'Marketing Strategy', 4)
) AS s(category, name, ord)
JOIN public.service_categories c ON c.name = s.category
ON CONFLICT DO NOTHING;
