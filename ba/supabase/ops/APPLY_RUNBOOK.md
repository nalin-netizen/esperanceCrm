# Applying EOS migrations to Supabase project `mjnxvswkuijhemzexjxz`

Checked 2026-12-08 (read-only, publishable key): the `public` schema has no EOS tables
and public signup is enabled. Migrations 0001-0020 create everything; nothing is dropped
or deleted. Do NOT use `--include-seed`: `seed.sql` holds fictional dev people and leads.

## 0. Dashboard, before pushing
- Database > Extensions: enable **pg_cron** (0006 schedules the 7 PM IST missed-report job;
  without it the schedule is skipped and the API cron route must be used instead).
- Authentication > Sign In / Providers: turn **off** "Allow new users to sign up".
  Keep Email enabled; leave every social provider, phone and anonymous sign-in off.
- Authentication > Email: magic link / OTP are not offered by the EOS login page; no change needed.

## 1. CLI (run from `D:\Esperance\ba`; the CLI is not installed, `npx` fetches it)
```powershell
cd D:\Esperance\ba
npx supabase@latest login
npx supabase@latest init
npx supabase@latest link --project-ref mjnxvswkuijhemzexjxz
npx supabase@latest db push --dry-run --remote
npx supabase@latest db push --remote
```
- `init` only adds `supabase/config.toml`; existing migrations are kept. Answer "N" to the VS Code / IntelliJ prompts.
- `link` asks for the database password. Type it at the prompt; never put it in a file or chat.
- `--dry-run` must list exactly 0001 ... 0020. Stop if it lists anything else.

## 2. Verify (SQL editor): `supabase/ops/verify_after_push.sql` (read-only)

## 3. First admin: `supabase/ops/bootstrap_first_admin.sql` (follow its header)

## 4. Switch the app to Supabase
In `Fe/.env.local`: add `SUPABASE_SECRET_KEY=` (Settings > API Keys > secret key), then delete
`EOS_LOCAL_DEV_STORE=true`, and restart the dev server. Sign in as the admin; you will be asked to
change the temporary password.
