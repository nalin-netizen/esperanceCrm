-- ============================================================================
-- Esperance Operating System (EOS V1.1)
-- Migration 0011: Indexes for database-paged list screens
-- ============================================================================
--
-- The Deals board/table, Proposals table and HR candidate board/table and
-- interview list now page, filter and order in Postgres. These composite
-- indexes match those WHERE + ORDER BY shapes so each page is an index range
-- scan instead of a sort over the whole table.
--
-- Non-destructive: CREATE INDEX IF NOT EXISTS only. Plain CREATE INDEX because
-- Supabase migrations run in a transaction; on very large tables apply these
-- manually with CREATE INDEX CONCURRENTLY outside a transaction instead.
-- ============================================================================

-- Deals board: newest per stage; table: stage filter, newest first.
CREATE INDEX IF NOT EXISTS idx_deals_stage_updated ON public.deals(stage, updated_at DESC);

-- Proposals table: newest first, optional status filter, own scope.
CREATE INDEX IF NOT EXISTS idx_proposals_created ON public.proposals(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_proposals_status_created ON public.proposals(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_proposals_uploader_created ON public.proposals(uploaded_by, created_at DESC);

-- HR candidate board/table: newest per stage, newest overall.
CREATE INDEX IF NOT EXISTS idx_candidates_stage_updated ON public.candidates(stage, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_candidates_updated ON public.candidates(updated_at DESC);

-- HR interviews: upcoming (>= now, ascending) and past (< now, descending).
CREATE INDEX IF NOT EXISTS idx_interviews_scheduled_at ON public.interviews(scheduled_at);
