-- ============================================================================
-- Esperance Operating System (EOS V1.1)
-- Migration 0039: End-to-End Service Integration across Deals, Proposals,
--                 Projects, Workflow Templates, Work Items & Client Requirements
-- ============================================================================

-- 1. Service workflow templates (configurable project task blueprints per service)
CREATE TABLE IF NOT EXISTS public.service_workflow_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL REFERENCES public.services(id) ON DELETE CASCADE,
  task_title TEXT NOT NULL CHECK (char_length(btrim(task_title)) BETWEEN 2 AND 200),
  description TEXT CHECK (description IS NULL OR char_length(description) <= 2000),
  work_type TEXT NOT NULL DEFAULT 'general' CHECK (work_type ~ '^[a-z][a-z0-9_]{1,39}$'),
  acceptance_criteria TEXT CHECK (acceptance_criteria IS NULL OR char_length(acceptance_criteria) <= 2000),
  estimated_minutes INTEGER CHECK (estimated_minutes IS NULL OR (estimated_minutes > 0 AND estimated_minutes <= 100000)),
  default_role_hint TEXT CHECK (default_role_hint IS NULL OR char_length(default_role_hint) <= 80),
  relative_due_days INTEGER NOT NULL DEFAULT 7 CHECK (relative_due_days BETWEEN 0 AND 365),
  review_required BOOLEAN NOT NULL DEFAULT true,
  display_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_service_workflow_templates_service
  ON public.service_workflow_templates(service_id, display_order);

DROP TRIGGER IF EXISTS trg_service_workflow_templates_updated_at ON public.service_workflow_templates;
CREATE TRIGGER trg_service_workflow_templates_updated_at
  BEFORE UPDATE ON public.service_workflow_templates
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

ALTER TABLE public.service_workflow_templates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS service_workflow_templates_select ON public.service_workflow_templates;
CREATE POLICY service_workflow_templates_select ON public.service_workflow_templates FOR SELECT TO authenticated
  USING ((SELECT public.app_is_active()));

DROP POLICY IF EXISTS service_workflow_templates_admin ON public.service_workflow_templates;
CREATE POLICY service_workflow_templates_admin ON public.service_workflow_templates FOR ALL TO authenticated
  USING ((SELECT public.app_is_active()) AND (SELECT public.app_role()) = 'admin')
  WITH CHECK ((SELECT public.app_is_active()) AND (SELECT public.app_role()) = 'admin');

-- 2. Deal service line items (keeps multi-service commercial allocation exact & non-double-counted)
CREATE TABLE IF NOT EXISTS public.deal_service_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id UUID NOT NULL REFERENCES public.deals(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  service_id UUID REFERENCES public.services(id) ON DELETE RESTRICT,
  lead_service_id UUID REFERENCES public.lead_services(id) ON DELETE SET NULL,
  other_description TEXT CHECK (other_description IS NULL OR char_length(btrim(other_description)) BETWEEN 3 AND 300),
  billing_model TEXT CHECK (
    billing_model IS NULL OR billing_model IN
      ('one_time', 'monthly_retainer', 'annual_retainer', 'hourly', 'per_deliverable', 'milestone', 'custom_quote')
  ),
  quantity NUMERIC(10, 2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit TEXT CHECK (unit IS NULL OR char_length(unit) <= 40),
  unit_price_paise BIGINT NOT NULL DEFAULT 0 CHECK (unit_price_paise >= 0),
  total_price_paise BIGINT NOT NULL DEFAULT 0 CHECK (total_price_paise >= 0),
  estimated_duration_days INTEGER CHECK (estimated_duration_days IS NULL OR estimated_duration_days BETWEEN 1 AND 3650),
  deliverables_summary TEXT CHECK (deliverables_summary IS NULL OR char_length(deliverables_summary) <= 4000),
  notes TEXT CHECK (notes IS NULL OR char_length(notes) <= 2000),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT deal_service_items_service_or_other_ck CHECK ((service_id IS NOT NULL) <> (other_description IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_deal_service_items_deal ON public.deal_service_items(deal_id);
CREATE INDEX IF NOT EXISTS idx_deal_service_items_service ON public.deal_service_items(service_id) WHERE service_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_deal_service_items_updated_at ON public.deal_service_items;
CREATE TRIGGER trg_deal_service_items_updated_at
  BEFORE UPDATE ON public.deal_service_items
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

ALTER TABLE public.deal_service_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS deal_service_items_select ON public.deal_service_items;
CREATE POLICY deal_service_items_select ON public.deal_service_items FOR SELECT TO authenticated
  USING ((SELECT public.app_is_active()) AND public.can_access_crm_entity('deal', deal_id));

DROP POLICY IF EXISTS deal_service_items_write ON public.deal_service_items;
CREATE POLICY deal_service_items_write ON public.deal_service_items FOR ALL TO authenticated
  USING ((SELECT public.app_is_active()) AND public.can_access_crm_entity('deal', deal_id))
  WITH CHECK ((SELECT public.app_is_active()) AND public.can_access_crm_entity('deal', deal_id));

-- 3. Immutable proposal service line-item snapshots & approval fields
ALTER TABLE public.proposals
  ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'not_submitted'
    CHECK (approval_status IN ('not_submitted', 'pending_approval', 'approved', 'changes_requested')),
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approval_notes TEXT,
  ADD COLUMN IF NOT EXISTS scope_summary TEXT,
  ADD COLUMN IF NOT EXISTS payment_terms TEXT,
  ADD COLUMN IF NOT EXISTS pdf_generated_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.proposal_service_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id UUID NOT NULL REFERENCES public.proposals(id) ON DELETE CASCADE,
  service_id UUID REFERENCES public.services(id) ON DELETE RESTRICT,
  service_code_snapshot TEXT,
  service_name_snapshot TEXT NOT NULL,
  description_snapshot TEXT,
  deliverables_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  billing_model TEXT,
  quantity NUMERIC(10, 2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit TEXT,
  unit_price_paise BIGINT NOT NULL DEFAULT 0 CHECK (unit_price_paise >= 0),
  line_total_paise BIGINT NOT NULL DEFAULT 0 CHECK (line_total_paise >= 0),
  timeline_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_proposal_service_items_proposal ON public.proposal_service_items(proposal_id);
CREATE INDEX IF NOT EXISTS idx_proposal_service_items_service ON public.proposal_service_items(service_id) WHERE service_id IS NOT NULL;

ALTER TABLE public.proposal_service_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS proposal_service_items_select ON public.proposal_service_items;
CREATE POLICY proposal_service_items_select ON public.proposal_service_items FOR SELECT TO authenticated
  USING ((SELECT public.app_is_active()) AND public.can_access_crm_entity('proposal', proposal_id));

DROP POLICY IF EXISTS proposal_service_items_insert ON public.proposal_service_items;
CREATE POLICY proposal_service_items_insert ON public.proposal_service_items FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.app_is_active()) AND public.can_access_crm_entity('proposal', proposal_id));

-- 4. Project service links & work_items.service_id
CREATE TABLE IF NOT EXISTS public.project_services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  service_id UUID REFERENCES public.services(id) ON DELETE RESTRICT,
  other_description TEXT CHECK (other_description IS NULL OR char_length(btrim(other_description)) BETWEEN 3 AND 300),
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  manager_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  deliverables_summary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT project_services_service_or_other_ck CHECK ((service_id IS NOT NULL) <> (other_description IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_project_services_unique
  ON public.project_services(project_id, service_id)
  WHERE service_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_project_services_service ON public.project_services(service_id) WHERE service_id IS NOT NULL;

ALTER TABLE public.project_services ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS project_services_select ON public.project_services;
CREATE POLICY project_services_select ON public.project_services FOR SELECT TO authenticated
  USING ((SELECT public.app_is_active()) AND public.can_access_crm_entity('project', project_id));

DROP POLICY IF EXISTS project_services_write ON public.project_services;
CREATE POLICY project_services_write ON public.project_services FOR ALL TO authenticated
  USING ((SELECT public.app_is_active()) AND public.app_manages_project(project_id))
  WITH CHECK ((SELECT public.app_is_active()) AND public.app_manages_project(project_id));

ALTER TABLE public.work_items
  ADD COLUMN IF NOT EXISTS service_id UUID REFERENCES public.services(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_work_items_service ON public.work_items(service_id) WHERE archived_at IS NULL AND service_id IS NOT NULL;

ALTER TABLE public.client_requirements
  ADD COLUMN IF NOT EXISTS service_ids UUID[] NOT NULL DEFAULT '{}'::uuid[];

REVOKE ALL ON public.service_workflow_templates, public.deal_service_items, public.proposal_service_items, public.project_services FROM anon;
GRANT SELECT ON public.service_workflow_templates, public.deal_service_items, public.proposal_service_items, public.project_services TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.service_workflow_templates, public.deal_service_items, public.project_services TO authenticated;
GRANT INSERT ON public.proposal_service_items TO authenticated;

-- 5. Seed starter configurable task templates for core starter services (idempotent; only if none exist yet)
INSERT INTO public.service_workflow_templates (service_id, task_title, work_type, relative_due_days, display_order)
SELECT s.id, t.task_title, t.work_type, t.due_days, t.ord
FROM (VALUES
  ('Website Development', 'Requirement discovery & sitemap', 'operations', 3, 1),
  ('Website Development', 'UI/UX wireframes & visual design', 'creative', 7, 2),
  ('Website Development', 'Frontend & backend development', 'development', 16, 3),
  ('Website Development', 'QA testing & client UAT', 'bug_fix', 21, 4),
  ('Website Development', 'Production deployment & handover', 'development', 25, 5),
  ('Social Media Management', 'Content strategy & monthly calendar', 'creative', 4, 1),
  ('Social Media Management', 'Copywriting & post creatives', 'creative', 8, 2),
  ('Social Media Management', 'Reel production & editing', 'creative', 12, 3),
  ('Social Media Management', 'Publishing & monthly analytics report', 'operations', 28, 4),
  ('Performance Marketing', 'Audience strategy & ad account setup', 'operations', 3, 1),
  ('Performance Marketing', 'Ad creatives & copy variations', 'creative', 6, 2),
  ('Performance Marketing', 'Campaign launch, optimization & report', 'operations', 14, 3),
  ('Search Engine Optimization', 'Technical SEO audit & crawl fixes', 'development', 5, 1),
  ('Search Engine Optimization', 'Keyword research & on-page optimization', 'operations', 10, 2),
  ('Search Engine Optimization', 'Monthly ranking & traffic report', 'operations', 28, 3)
) AS t(service_name, task_title, work_type, due_days, ord)
JOIN public.services s ON lower(btrim(s.name)) = lower(t.service_name)
WHERE NOT EXISTS (
  SELECT 1 FROM public.service_workflow_templates w WHERE w.service_id = s.id
);
