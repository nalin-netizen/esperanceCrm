-- Migration 0014: Global Semantic Status, Lead Temperature, Multi-Entity Priority,
-- Extended Tag Management, and KPI Performance Threshold Settings

-- 1. Separate Lead Temperature & Workflow Status cleanly without altering legacy `leads.status`
ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS temperature TEXT NOT NULL DEFAULT 'cold',
  ADD COLUMN IF NOT EXISTS workflow_status TEXT NOT NULL DEFAULT 'new';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_temperature_check') THEN
    ALTER TABLE public.leads
      ADD CONSTRAINT leads_temperature_check
      CHECK (temperature IN ('hot', 'warm', 'cold', 'unclassified'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_workflow_status_check') THEN
    ALTER TABLE public.leads
      ADD CONSTRAINT leads_workflow_status_check
      CHECK (workflow_status IN (
        'new', 'assigned', 'contacted', 'interested', 'follow_up_required',
        'qualified', 'unreachable', 'nurturing', 'not_interested',
        'disqualified', 'converted', 'archived'
      ));
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_priority_check') THEN
    ALTER TABLE public.leads DROP CONSTRAINT leads_priority_check;
  END IF;
  ALTER TABLE public.leads
    ADD CONSTRAINT leads_priority_check
    CHECK (priority IN ('none', 'low', 'medium', 'high', 'urgent', 'critical'));
END $$;

UPDATE public.leads
SET
  temperature = CASE
    WHEN status::text IN ('hot', 'warm', 'cold') THEN status::text
    ELSE 'unclassified'
  END,
  workflow_status = CASE
    WHEN archived_at IS NOT NULL THEN 'archived'
    WHEN EXISTS (SELECT 1 FROM public.clients c WHERE c.lead_id = leads.id AND c.archived_at IS NULL) THEN 'converted'
    WHEN interested = true THEN 'interested'
    WHEN last_contacted_at IS NOT NULL THEN 'contacted'
    WHEN current_handler_id IS DISTINCT FROM original_generator_id THEN 'assigned'
    ELSE 'new'
  END;

CREATE INDEX IF NOT EXISTS idx_leads_temperature_active ON public.leads(temperature, created_at DESC) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_leads_workflow_active ON public.leads(workflow_status, updated_at DESC) WHERE archived_at IS NULL;

-- 2. Consistent Priority across Clients, Deals, Activities, Meetings
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'medium';
ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'medium';
ALTER TABLE public.activities
  ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'medium';
ALTER TABLE public.meetings
  ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'medium';

-- 3. Extended Tag Architecture (categories, descriptions, archive/restore, controlled accessible colors, normalized uniqueness)
ALTER TABLE public.tags
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS archived_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tags_color_check') THEN
    ALTER TABLE public.tags DROP CONSTRAINT tags_color_check;
  END IF;
  ALTER TABLE public.tags
    ADD CONSTRAINT tags_color_check
    CHECK (color IN (
      'brand', 'green', 'emerald', 'blue', 'cyan', 'purple', 'violet',
      'indigo', 'orange', 'amber', 'red', 'rose', 'pink', 'teal', 'slate', 'gray'
    ));
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tags_category_check') THEN
    ALTER TABLE public.tags
      ADD CONSTRAINT tags_category_check
      CHECK (category IN ('general', 'service', 'source', 'custom'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tags_normalized_name ON public.tags(lower(trim(name)));
CREATE INDEX IF NOT EXISTS idx_tags_active_category ON public.tags(category, name) WHERE archived_at IS NULL;

-- 4. Configurable KPI Performance Thresholds
INSERT INTO public.application_settings (key, value, description, is_sensitive)
VALUES (
  'kpi_thresholds',
  '{
    "exceptional": 120,
    "target_achieved": 100,
    "on_track": 80,
    "needs_improvement": 60,
    "below_target": 40
  }'::jsonb,
  'Default achievement percentage thresholds for higher-is-better KPI evaluation',
  false
)
ON CONFLICT (key) DO NOTHING;
