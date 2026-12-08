/**
 * Development-only Supabase Auth user provisioning script.
 * Matches the profile UUIDs in ba/supabase/seed.sql so local/dev login works
 * without hardcoding shared default passwords in source control.
 *
 * Usage:
 *   $env:NEXT_PUBLIC_SUPABASE_URL="https://your-project.supabase.co"
 *   $env:SUPABASE_SERVICE_ROLE_KEY="your-service-role-key"
 *   $env:DEV_SEED_PASSWORD="YourStrongDevPassword123!"
 *   node ba/scripts/seed-dev-users.mjs
 */

import { createClient } from "@supabase/supabase-js";

if (process.env.NODE_ENV === "production") {
  console.error("Refusing to run dev user seeding in production.");
  process.exit(1);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const password = process.env.DEV_SEED_PASSWORD;

if (!url || !serviceKey || !password || password.length < 10) {
  console.error(
    "Set NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and DEV_SEED_PASSWORD (min 10 chars)."
  );
  process.exit(1);
}

const DEV_ACCOUNTS = [
  { id: "22222222-2222-4222-8222-222222222201", email: "admin.dev@esperancetech.local", name: "Aarav Mehta", role: "admin" },
  { id: "22222222-2222-4222-8222-222222222202", email: "ops.dev@esperancetech.local", name: "Priya Nair", role: "ops_manager" },
  { id: "22222222-2222-4222-8222-222222222203", email: "manager.dev@esperancetech.local", name: "Rohan Kulkarni", role: "manager" },
  { id: "22222222-2222-4222-8222-222222222204", email: "hr.dev@esperancetech.local", name: "Ananya Sharma", role: "hr" },
  { id: "22222222-2222-4222-8222-222222222205", email: "sdr.dev@esperancetech.local", name: "Kabir Verma", role: "sdr" },
  { id: "22222222-2222-4222-8222-222222222206", email: "bdm.dev@esperancetech.local", name: "Meera Iyer", role: "bdm" },
  { id: "22222222-2222-4222-8222-222222222207", email: "sales.dev@esperancetech.local", name: "Vikram Joshi", role: "sales" }
];

const supabase = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false }
});

for (const acc of DEV_ACCOUNTS) {
  const { error } = await supabase.auth.admin.createUser({
    id: acc.id,
    email: acc.email,
    password,
    email_confirm: true,
    user_metadata: { full_name: acc.name, role: acc.role }
  });
  if (error && !error.message.toLowerCase().includes("already")) {
    console.error(`Failed for ${acc.email}: ${error.message}`);
  } else {
    console.log(`Provisioned ${acc.role}: ${acc.email}`);
  }
}
