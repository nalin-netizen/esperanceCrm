-- EOS: create the FIRST Admin's employee profile. Run once, in the Supabase
-- SQL editor, after the migrations are pushed.
--
-- Before running:
--   1. Dashboard > Authentication > Users > Add user > Create new user.
--      Enter the admin's work email and a temporary password, and tick
--      "Auto Confirm User". (Passwords never go in this file.)
--   2. Replace the two placeholders below.
--
-- Every later employee is created from the app (Admin > Employees), which
-- provisions the auth account and profile together.

INSERT INTO public.profiles (
  id, full_name, email, role, employment_status, must_change_password, joining_date, activated_at
)
SELECT
  u.id,
  'REPLACE WITH FULL NAME',
  lower(u.email),
  'admin',
  'active',
  true,            -- forces a password change on first sign-in
  current_date,
  now()
FROM auth.users u
WHERE lower(u.email) = lower('REPLACE WITH ADMIN WORK EMAIL')
ON CONFLICT (id) DO NOTHING
RETURNING id, employee_code, email, role;

-- Expect exactly one row returned. Zero rows: the email does not match an
-- auth user (check step 1), or the profile already exists.
