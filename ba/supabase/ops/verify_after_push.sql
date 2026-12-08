-- EOS: read-only checks to run in the Supabase SQL editor after `supabase db push`.
-- Changes nothing.

-- 1. Migration history recorded by the CLI (expect 0001 .. 0020).
SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version;

-- 2. Public tables WITHOUT row level security (expect zero rows).
SELECT c.relname AS table_without_rls
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity;

-- 3. Table count (expect 59) and tables with no policy at all. A table listed
--    here is deny-all to browser/user clients (fine for server-only tables such
--    as notification_outbox or job_execution_history); report any others.
SELECT count(*) AS public_tables FROM pg_tables WHERE schemaname = 'public';
SELECT t.tablename AS table_without_policies
FROM pg_tables t
WHERE t.schemaname = 'public'
  AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = t.tablename);

-- 4. Policies that allow everything (expect zero rows).
SELECT tablename, policyname, cmd FROM pg_policies
WHERE schemaname = 'public' AND (qual = 'true' OR with_check = 'true');

-- 5. SECURITY DEFINER functions callable by anon (expect only RLS helper
--    functions such as app_role/app_is_active/can_*; never rpc_* or cron_*).
SELECT p.proname
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.prosecdef
  AND has_function_privilege('anon', p.oid, 'EXECUTE')
ORDER BY 1;

-- 6. Reference data present.
SELECT count(*) AS kpi_definitions FROM public.kpi_definitions;
SELECT key FROM public.application_settings ORDER BY key;

-- 7. pg_cron job (only if the pg_cron extension was enabled before the push).
SELECT jobname, schedule FROM cron.job WHERE jobname LIKE 'eos_%';
