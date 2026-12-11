import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ActorContext, AppRole, EmploymentStatus } from "@ba/types";
import { KPI_CATALOG } from "@ba/config/kpi-catalog";

type Row = Record<string, unknown>;

const DEV_PREVIEW_SECRET = crypto
  .createHash("sha256")
  .update(`eos-dev-preview:${process.cwd()}`)
  .digest("hex");

function assertDevModeAllowed() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Local development preview store is strictly prohibited in production.");
  }
}

const INITIAL_DEV_PASSWORDS = new Map<string, string>([
  ["admin.dev@esperancetech.local", "Admin123@"],
  ["ops.dev@esperancetech.local", "Admin123@"],
  ["manager.dev@esperancetech.local", "Admin123@"],
  ["hr.dev@esperancetech.local", "Admin123@"],
  ["sdr.dev@esperancetech.local", "Admin123@"],
  ["bdm.dev@esperancetech.local", "Admin123@"],
  ["sales.dev@esperancetech.local", "Admin123@"]
]);

// Next dev loads separate module copies for server actions, route handlers and
// page renders. Keeping the in-memory store on globalThis makes a write in one
// (e.g. creating a proposal via a server action) visible to the next page
// render. Local dev only; this module refuses to run in production.
type LocalDevGlobals = {
  __eosDevPasswords?: Map<string, string>;
  __eosDevBannedUsers?: Set<string>;
  __eosDevTables?: Record<string, Row[]>;
};
const devGlobals = globalThis as typeof globalThis & LocalDevGlobals;
const DEFAULT_DEV_PASSWORDS = (devGlobals.__eosDevPasswords ??= new Map<string, string>(INITIAL_DEV_PASSWORDS));
const BANNED_DEV_USERS = (devGlobals.__eosDevBannedUsers ??= new Set<string>());

const nowIso = () => new Date().toISOString();
const todayStr = () => new Date().toISOString().slice(0, 10);

const devTables: Record<string, Row[]> = (devGlobals.__eosDevTables ??= {
  teams: [
    {
      id: "11111111-1111-4111-8111-111111111101",
      name: "Inside Sales & SDR Pod A",
      code: "POD-A",
      description: "Outbound prospecting and initial client onboarding",
      manager_id: "22222222-2222-4222-8222-222222222203",
      is_active: true,
      created_at: nowIso(),
      updated_at: nowIso()
    },
    {
      id: "11111111-1111-4111-8111-111111111102",
      name: "Enterprise Commercial",
      code: "ENT-1",
      description: "BDM & Sales closing and commercial onboarding",
      manager_id: "22222222-2222-4222-8222-222222222203",
      is_active: true,
      created_at: nowIso(),
      updated_at: nowIso()
    }
  ],
  profiles: [
    {
      id: "22222222-2222-4222-8222-222222222201",
      employee_code: "ESP-E-0001",
      full_name: "Aarav Mehta",
      email: "admin.dev@esperancetech.local",
      phone: "+919810000001",
      designation: "Platform Administrator",
      department: "Administration",
      role: "admin",
      team_id: null,
      reporting_manager_id: null,
      employment_status: "active",
      joining_date: "2025-01-10",
      exit_date: null,
      must_change_password: false,
      created_at: nowIso(),
      updated_at: nowIso()
    },
    {
      id: "22222222-2222-4222-8222-222222222202",
      employee_code: "ESP-E-0002",
      full_name: "Priya Nair",
      email: "ops.dev@esperancetech.local",
      phone: "+919810000002",
      designation: "Head of Operations",
      department: "Operations",
      role: "ops_manager",
      team_id: null,
      reporting_manager_id: "22222222-2222-4222-8222-222222222201",
      employment_status: "active",
      joining_date: "2025-02-01",
      exit_date: null,
      must_change_password: false,
      created_at: nowIso(),
      updated_at: nowIso()
    },
    {
      id: "22222222-2222-4222-8222-222222222203",
      employee_code: "ESP-E-0003",
      full_name: "Rohan Kulkarni",
      email: "manager.dev@esperancetech.local",
      phone: "+919810000003",
      designation: "Sales Team Manager",
      department: "Sales",
      role: "manager",
      team_id: "11111111-1111-4111-8111-111111111101",
      reporting_manager_id: "22222222-2222-4222-8222-222222222202",
      employment_status: "active",
      joining_date: "2025-03-01",
      exit_date: null,
      must_change_password: false,
      created_at: nowIso(),
      updated_at: nowIso()
    },
    {
      id: "22222222-2222-4222-8222-222222222204",
      employee_code: "ESP-E-0004",
      full_name: "Ananya Sharma",
      email: "hr.dev@esperancetech.local",
      phone: "+919810000004",
      designation: "People & Talent Lead",
      department: "People & HR",
      role: "hr",
      team_id: null,
      reporting_manager_id: "22222222-2222-4222-8222-222222222201",
      employment_status: "active",
      joining_date: "2025-03-15",
      exit_date: null,
      must_change_password: false,
      created_at: nowIso(),
      updated_at: nowIso()
    },
    {
      id: "22222222-2222-4222-8222-222222222205",
      employee_code: "ESP-E-0005",
      full_name: "Kabir Verma",
      email: "sdr.dev@esperancetech.local",
      phone: "+919810000005",
      designation: "Senior SDR",
      department: "Inside Sales",
      role: "sdr",
      team_id: "11111111-1111-4111-8111-111111111101",
      reporting_manager_id: "22222222-2222-4222-8222-222222222203",
      employment_status: "active",
      joining_date: "2025-05-01",
      exit_date: null,
      must_change_password: false,
      created_at: nowIso(),
      updated_at: nowIso()
    },
    {
      id: "22222222-2222-4222-8222-222222222206",
      employee_code: "ESP-E-0006",
      full_name: "Meera Iyer",
      email: "bdm.dev@esperancetech.local",
      phone: "+919810000006",
      designation: "Business Development Manager",
      department: "Commercial",
      role: "bdm",
      team_id: "11111111-1111-4111-8111-111111111102",
      reporting_manager_id: "22222222-2222-4222-8222-222222222203",
      employment_status: "active",
      joining_date: "2025-05-15",
      exit_date: null,
      must_change_password: false,
      created_at: nowIso(),
      updated_at: nowIso()
    },
    {
      id: "22222222-2222-4222-8222-222222222207",
      employee_code: "ESP-E-0007",
      full_name: "Vikram Joshi",
      email: "sales.dev@esperancetech.local",
      phone: "+919810000007",
      designation: "Account Executive",
      department: "Sales",
      role: "sales",
      team_id: "11111111-1111-4111-8111-111111111102",
      reporting_manager_id: "22222222-2222-4222-8222-222222222203",
      employment_status: "active",
      joining_date: "2025-06-01",
      exit_date: null,
      must_change_password: false,
      created_at: nowIso(),
      updated_at: nowIso()
    }
  ],
  leads: [
    {
      id: "33333333-3333-4333-8333-333333333301",
      lead_code: "ESP-L-000001",
      company_name: "Kinetix Logistics Pvt. Ltd.",
      contact_name: "Suresh Babu",
      designation: "VP Operations",
      phone: "+919820111222",
      normalized_phone: "+919820111222",
      email: "suresh@kinetix.example",
      normalized_email: "suresh@kinetix.example",
      website: "https://kinetix.example",
      industry: "Logistics",
      city: "Bengaluru",
      country: "India",
      lead_source: "outbound_call",
      status: "hot",
      temperature: "hot",
      workflow_status: "converted",
      priority: "high",
      interested: true,
      original_generator_id: "22222222-2222-4222-8222-222222222205",
      current_handler_id: "22222222-2222-4222-8222-222222222206",
      team_id: "11111111-1111-4111-8111-111111111102",
      last_contacted_at: nowIso(),
      next_follow_up_at: nowIso(),
      notes: "Interested in CRM & Operations portal rollout.",
      upload_batch_id: null,
      duplicate_fingerprint: null,
      created_at: nowIso(),
      updated_at: nowIso()
    },
    {
      id: "33333333-3333-4333-8333-333333333302",
      lead_code: "ESP-L-000002",
      company_name: "Verve FinTech Solutions",
      contact_name: "Neha Kapoor",
      designation: "Head of Growth",
      phone: "+919820333444",
      normalized_phone: "+919820333444",
      email: "neha@vervefin.example",
      normalized_email: "neha@vervefin.example",
      website: "https://vervefin.example",
      industry: "FinTech",
      city: "Mumbai",
      country: "India",
      lead_source: "linkedin",
      status: "warm",
      temperature: "warm",
      workflow_status: "contacted",
      priority: "medium",
      interested: false,
      original_generator_id: "22222222-2222-4222-8222-222222222205",
      current_handler_id: "22222222-2222-4222-8222-222222222205",
      team_id: "11111111-1111-4111-8111-111111111101",
      last_contacted_at: nowIso(),
      next_follow_up_at: null,
      notes: "Requested case study before demo.",
      upload_batch_id: null,
      duplicate_fingerprint: null,
      created_at: nowIso(),
      updated_at: nowIso()
    }
  ],
  clients: [
    {
      id: "44444444-4444-4444-8444-444444444401",
      client_code: "ESP-C-000001",
      lead_id: "33333333-3333-4333-8333-333333333301",
      original_generator_id: "22222222-2222-4222-8222-222222222205",
      current_handler_id: "22222222-2222-4222-8222-222222222206",
      team_id: "11111111-1111-4111-8111-111111111102",
      company_name: "Kinetix Logistics Pvt. Ltd.",
      primary_contact_name: "Suresh Babu",
      primary_contact_phone: "+919820111222",
      primary_contact_email: "suresh@kinetix.example",
      website: "https://kinetix.example",
      industry: "Logistics",
      city: "Bengaluru",
      country: "India",
      gstin: null,
      billing_address: null,
      status: "prospect",
      onboarding_status: "not_started",
      onboarded_by: null,
      onboarded_at: null,
      delivery_contact_id: null,
      delivery_acknowledged_by: null,
      delivery_acknowledged_at: null,
      delivery_notes: null,
      created_at: nowIso(),
      updated_at: nowIso()
    }
  ],
  client_requirements: [
    {
      id: "45555555-4444-4444-8444-444444444401",
      client_id: "44444444-4444-4444-8444-444444444401",
      interested_services: ["Enterprise Web Platform", "CRM & Sales Automation"],
      business_objectives: "Unify sales pipeline and client onboarding",
      scope_summary: "End-to-end internal CRM and sales dashboard rollout for 40 users.",
      budget_paise: 45000000,
      expected_timeline: "Q1 2027",
      notes: "Requires multi-role dashboards",
      captured_by: "22222222-2222-4222-8222-222222222205",
      captured_at: nowIso(),
      created_at: nowIso()
    }
  ],
  client_transfers: [],
  lead_assignments: [],
  lead_uploads: [],
  activity_uploads: [],
  import_staging_rows: [],
  activities: [
    {
      id: "66666666-6666-4666-8666-666666666601",
      lead_id: "33333333-3333-4333-8333-333333333301",
      client_id: "44444444-4444-4444-8444-444444444401",
      performer_id: "22222222-2222-4222-8222-222222222205",
      activity_type: "call",
      call_outcome: "interested",
      duration_seconds: 245,
      work_at: nowIso(),
      scheduled_follow_up_at: null,
      notes: "Qualified decision maker and captured initial scope.",
      duplicate_fingerprint: "dev-act-1",
      created_at: nowIso()
    }
  ],
  meetings: [
    {
      id: "77777777-7777-4777-8777-777777777701",
      lead_id: "33333333-3333-4333-8333-333333333301",
      client_id: "44444444-4444-4444-8444-444444444401",
      organizer_id: "22222222-2222-4222-8222-222222222206",
      attendee_ids: ["22222222-2222-4222-8222-222222222206"],
      title: "Kinetix Architecture & Scope Discovery",
      scheduled_at: nowIso(),
      duration_minutes: 45,
      location_or_link: "Google Meet",
      status: "scheduled",
      created_at: nowIso()
    }
  ],
  deals: [
    {
      id: "88888888-8888-4888-8888-888888888801",
      deal_code: "ESP-D-000001",
      lead_id: "33333333-3333-4333-8333-333333333301",
      client_id: "44444444-4444-4444-8444-444444444401",
      owner_id: "22222222-2222-4222-8222-222222222206",
      team_id: "11111111-1111-4111-8111-111111111102",
      title: "Kinetix Logistics CRM Rollout",
      stage: "proposal_sent",
      value_paise: 45000000,
      expected_close_date: todayStr(),
      created_at: nowIso(),
      updated_at: nowIso()
    }
  ],
  proposals: [],
  services: [
    {
      id: "99999999-9999-4999-8999-999999999901",
      code: "SRV-WEB-CORE",
      name: "Enterprise Web Platform",
      description: "Full-stack Next.js and cloud web application development",
      is_standard: true,
      base_price_paise: 45000000,
      is_active: true
    },
    {
      id: "99999999-9999-4999-8999-999999999902",
      code: "SRV-GROWTH-CRM",
      name: "CRM & Sales Automation",
      description: "Pipeline setup, lead automation, and analytics integration",
      is_standard: true,
      base_price_paise: 25000000,
      is_active: true
    }
  ],
  client_services: [],
  terms_templates: [
    {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      name: "Esperance Standard MSA & Commercial Terms",
      version: "v1.1",
      body_markdown: "# Esperance Tech Pvt. Ltd. — Master Services Terms (v1.1)\n\nStandard SLA and mutual NDA.",
      is_active: true,
      published_at: nowIso()
    }
  ],
  client_terms: [],
  daily_updates: [],
  job_openings: [
    {
      id: "55555555-5555-4555-8555-555555555501",
      title: "Enterprise SDR",
      department: "Revenue Operations",
      team_id: "11111111-1111-4111-8111-111111111101",
      hiring_manager_id: "22222222-2222-4222-8222-222222222203",
      openings_count: 2,
      status: "open",
      location: "Bengaluru (Hybrid)",
      created_at: nowIso()
    }
  ],
  candidates: [
    {
      id: "56666666-5555-4555-8555-555555555501",
      job_opening_id: "55555555-5555-4555-8555-555555555501",
      full_name: "Devika Menon",
      email: "devika.candidate@example.com",
      phone: "+919845000111",
      stage: "interview",
      source: "LinkedIn",
      created_at: nowIso(),
      updated_at: nowIso()
    }
  ],
  interviews: [],
  employee_documents: [],
  employee_private: [],
  tags: [
    {
      id: "ddddddd1-dddd-4ddd-8ddd-ddddddddddd1",
      name: "Enterprise SLA",
      slug: "enterprise-sla",
      color: "purple",
      category: "custom",
      description: "High-touch enterprise delivery account",
      is_active: true,
      archived_at: null,
      archived_by: null,
      created_by: "22222222-2222-4222-8222-222222222201",
      created_at: nowIso(),
      updated_at: nowIso()
    },
    {
      id: "ddddddd2-dddd-4ddd-8ddd-ddddddddddd2",
      name: "CRM Development",
      slug: "crm-development",
      color: "cyan",
      category: "service",
      description: "CRM workflow implementation & integration",
      is_active: true,
      archived_at: null,
      archived_by: null,
      created_by: "22222222-2222-4222-8222-222222222201",
      created_at: nowIso(),
      updated_at: nowIso()
    },
    {
      id: "ddddddd3-dddd-4ddd-8ddd-ddddddddddd3",
      name: "SEO",
      slug: "seo",
      color: "green",
      category: "service",
      description: "Organic search engine optimization scope",
      is_active: true,
      archived_at: null,
      archived_by: null,
      created_by: "22222222-2222-4222-8222-222222222201",
      created_at: nowIso(),
      updated_at: nowIso()
    }
  ],
  lead_tags: [
    { lead_id: "33333333-3333-4333-8333-333333333301", tag_id: "ddddddd1-dddd-4ddd-8ddd-ddddddddddd1", created_by: "22222222-2222-4222-8222-222222222201", created_at: nowIso() },
    { lead_id: "33333333-3333-4333-8333-333333333301", tag_id: "ddddddd2-dddd-4ddd-8ddd-ddddddddddd2", created_by: "22222222-2222-4222-8222-222222222201", created_at: nowIso() },
    { lead_id: "33333333-3333-4333-8333-333333333302", tag_id: "ddddddd3-dddd-4ddd-8ddd-ddddddddddd3", created_by: "22222222-2222-4222-8222-222222222201", created_at: nowIso() }
  ],
  client_tags: [
    { client_id: "44444444-4444-4444-8444-444444444401", tag_id: "ddddddd1-dddd-4ddd-8ddd-ddddddddddd1", created_by: "22222222-2222-4222-8222-222222222201", created_at: nowIso() },
    { client_id: "44444444-4444-4444-8444-444444444401", tag_id: "ddddddd2-dddd-4ddd-8ddd-ddddddddddd2", created_by: "22222222-2222-4222-8222-222222222201", created_at: nowIso() }
  ],
  client_contacts: [],
  notifications: [
    {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      recipient_id: "22222222-2222-4222-8222-222222222201",
      category: "account",
      event_type: "local_dev_ready",
      title: "EOS Local Preview Active",
      message: "You are previewing Esperance OS with local development seed data prior to Supabase setup.",
      action_url: "/settings",
      is_read: false,
      created_at: nowIso()
    }
  ],
  audit_log: [
    {
      id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      actor_id: "22222222-2222-4222-8222-222222222201",
      actor_role: "admin",
      action: "system.dev_seed_initialized",
      entity_type: "profile",
      entity_id: "22222222-2222-4222-8222-222222222201",
      reason: "Local development workspace initialized",
      created_at: nowIso()
    }
  ],
  application_settings: [
    {
      key: "company_profile",
      value: { name: "Esperance Tech Pvt. Ltd.", timezone: "Asia/Kolkata", currency: "INR" },
      description: "Company metadata and locale",
      is_sensitive: false
    },
    {
      key: "transfer_policy",
      value: { require_manager_approval: true, allow_direct_sdr_transfer: false, allow_admin_ops_override: true },
      description: "Client transfer approval policy",
      is_sensitive: false
    },
    {
      key: "auth_policy",
      value: { method: "email_password_only", public_signup_enabled: false, magic_link_enabled: false },
      description: "Admin-controlled email and password authentication policy",
      is_sensitive: false
    },
    {
      key: "kpi_thresholds",
      value: { exceptional: 120, target_achieved: 100, on_track: 80, needs_improvement: 60, below_target: 40 },
      description: "Default achievement percentage thresholds for KPI evaluation",
      is_sensitive: false
    }
  ],
  working_calendars: [],
  job_execution_history: [],
  employee_sessions: [],
  work_schedules: [
    {
      id: "e5e5e5e5-e5e5-4e5e-8e5e-e5e5e5e50001",
      name: "General Shift (IST)",
      code: "GENERAL-IST",
      team_id: null,
      user_id: null,
      is_default: true,
      timezone: "Asia/Kolkata",
      shift_start_time: "09:30",
      shift_end_time: "18:30",
      grace_minutes: 15,
      half_day_minutes: 240,
      full_day_minutes: 480,
      weekly_off_days: [0, 6],
      allow_wfh: true,
      require_location_selection: false,
      is_active: true,
      created_at: nowIso(),
      updated_at: nowIso()
    }
  ],
  company_holidays: [
    {
      id: "e6e6e6e6-e6e6-4e6e-8e6e-e6e6e6e60001",
      holiday_date: "2026-01-26",
      name: "Republic Day",
      holiday_type: "public",
      is_mandatory: true,
      description: "National public holiday",
      created_at: nowIso(),
      updated_at: nowIso()
    },
    {
      id: "e6e6e6e6-e6e6-4e6e-8e6e-e6e6e6e60002",
      holiday_date: "2026-08-15",
      name: "Independence Day",
      holiday_type: "public",
      is_mandatory: true,
      description: "National public holiday",
      created_at: nowIso(),
      updated_at: nowIso()
    },
    {
      id: "e6e6e6e6-e6e6-4e6e-8e6e-e6e6e6e60003",
      holiday_date: "2026-12-25",
      name: "Christmas Day",
      holiday_type: "public",
      is_mandatory: true,
      description: "Company & public holiday",
      created_at: nowIso(),
      updated_at: nowIso()
    }
  ],
  attendance_records: [],
  attendance_intervals: [],
  attendance_breaks: [],
  work_arrangements: [],
  leave_requests: [],
  attendance_corrections: [],
  employee_status_state: [],
  service_workflow_templates: [],
  deal_service_items: [],
  proposal_service_items: [],
  project_services: [],
  departments: [
    { id: "d1000000-0000-4000-8000-000000000001", name: "Executive & Administration", code: "EXEC", is_active: true },
    { id: "d1000000-0000-4000-8000-000000000002", name: "Sales & Business Development", code: "SALES", is_active: true },
    { id: "d1000000-0000-4000-8000-000000000003", name: "Client Operations & Delivery", code: "OPS", is_active: true },
    { id: "d1000000-0000-4000-8000-000000000004", name: "Human Resources", code: "HR", is_active: true }
  ],
  designations: [
    { id: "d2000000-0000-4000-8000-000000000001", name: "Platform Administrator", code: "DES-ADMIN", is_active: true },
    { id: "d2000000-0000-4000-8000-000000000002", name: "Operations Manager", code: "DES-OPSMGR", is_active: true },
    { id: "d2000000-0000-4000-8000-000000000003", name: "Sales Team Manager", code: "DES-MGR", is_active: true },
    { id: "d2000000-0000-4000-8000-000000000004", name: "HR Manager", code: "DES-HRMGR", is_active: true },
    { id: "d2000000-0000-4000-8000-000000000005", name: "Senior SDR", code: "DES-SRSDR", is_active: true },
    { id: "d2000000-0000-4000-8000-000000000006", name: "Business Development Manager", code: "DES-BDM", is_active: true },
    { id: "d2000000-0000-4000-8000-000000000007", name: "Account Executive", code: "DES-AE", is_active: true }
  ]
});

// Mirrors the kpi_definitions rows that migrations 0003/0019 seed in Supabase,
// so Admin KPI configuration (weight / active flag) works in local dev. Seeded
// only when empty (a read auto-creates the table as []) so an already-running
// dev server picks it up on reload without discarding edits.
if (!devTables.kpi_definitions?.length) devTables.kpi_definitions = KPI_CATALOG.map((k) => ({
  code: k.code,
  name: k.name,
  description: k.description,
  applicable_role: k.roles[0] ?? null,
  applicable_roles: [...k.roles],
  period: k.defaultTargetPeriod,
  unit: k.unit,
  default_target: k.defaultTarget,
  red_threshold: 0,
  green_threshold: 0,
  is_configurable_pending_approval: k.provisional,
  is_active: true,
  direction: k.direction,
  weight: k.defaultWeight,
  min_sample: k.minSample ?? null,
  category: k.category
}));

export function authenticateLocalDevUser(email: string, password: string): {
  actor: ActorContext;
  errorCode?: string;
} | null {
  assertDevModeAllowed();
  const normalized = email.trim().toLowerCase();
  const expectedPassword = DEFAULT_DEV_PASSWORDS.get(normalized);
  if (!expectedPassword || password !== expectedPassword) {
    return null;
  }
  const profile = devTables.profiles?.find((p) => String(p.email).toLowerCase() === normalized);
  if (!profile) return null;

  const status = String(profile.employment_status) as EmploymentStatus;
  const acctStatus = String(profile.account_status ?? "active");
  const isBlocked =
    BANNED_DEV_USERS.has(String(profile.id)) ||
    Boolean(profile.archived_at) ||
    status === "inactive" ||
    status === "exited" ||
    status === "invited" ||
    acctStatus === "disabled" ||
    acctStatus === "suspended" ||
    acctStatus === "revoked" ||
    acctStatus === "not_created";
  if (isBlocked) {
    return {
      actor: {
        userId: String(profile.id), employeeCode: profile.employee_code ? String(profile.employee_code) : null,
        email: String(profile.email),
        fullName: String(profile.full_name),
        role: profile.role as AppRole,
        teamId: (profile.team_id as string | null) ?? null,
        reportingManagerId: (profile.reporting_manager_id as string | null) ?? null,
        employmentStatus: status,
        accountStatus: acctStatus as never,
        mustChangePassword: Boolean(profile.must_change_password)
      },
      errorCode: "ACCOUNT_DISABLED"
    };
  }

  return {
    actor: {
      userId: String(profile.id), employeeCode: profile.employee_code ? String(profile.employee_code) : null,
      email: String(profile.email),
      fullName: String(profile.full_name),
      role: profile.role as AppRole,
      teamId: (profile.team_id as string | null) ?? null,
      reportingManagerId: (profile.reporting_manager_id as string | null) ?? null,
      employmentStatus: status,
      accountStatus: acctStatus as never,
      mustChangePassword: Boolean(profile.must_change_password)
    }
  };
}

export function signLocalDevSessionCookie(userId: string): string {
  assertDevModeAllowed();
  const sig = crypto.createHmac("sha256", DEV_PREVIEW_SECRET).update(userId).digest("hex");
  return `${userId}.${sig}`;
}

export function createLocalDevAuthAccount(input: {
  email: string;
  password: string;
  banned?: boolean;
}): { userId: string } {
  assertDevModeAllowed();
  const normalized = input.email.trim().toLowerCase();
  const exists = devTables.profiles?.some((p) => String(p.email).toLowerCase() === normalized);
  if (exists || DEFAULT_DEV_PASSWORDS.has(normalized)) {
    throw new Error("An employee account with this work email already exists.");
  }
  const userId = crypto.randomUUID();
  DEFAULT_DEV_PASSWORDS.set(normalized, input.password);
  if (input.banned) BANNED_DEV_USERS.add(userId);
  return { userId };
}

export function deleteLocalDevAuthAccount(userId: string): void {
  assertDevModeAllowed();
  const prof = devTables.profiles?.find((p) => p.id === userId);
  if (prof) {
    DEFAULT_DEV_PASSWORDS.delete(String(prof.email).toLowerCase());
  }
  BANNED_DEV_USERS.delete(userId);
}

export function setLocalDevUserPassword(
  userId: string,
  newPassword: string,
  mustChangePassword: boolean
): void {
  assertDevModeAllowed();
  const prof = devTables.profiles?.find((p) => p.id === userId);
  if (!prof) {
    throw new Error("Employee profile not found.");
  }
  DEFAULT_DEV_PASSWORDS.set(String(prof.email).toLowerCase(), newPassword);
  prof.must_change_password = mustChangePassword;
  prof.password_changed_at = mustChangePassword ? prof.password_changed_at : nowIso();
  prof.updated_at = nowIso();
}

export function renameLocalDevUserEmail(oldEmail: string, newEmail: string): void {
  assertDevModeAllowed();
  const prev = oldEmail.trim().toLowerCase();
  const next = newEmail.trim().toLowerCase();
  if (prev === next) return;
  const pw = DEFAULT_DEV_PASSWORDS.get(prev);
  if (pw) {
    DEFAULT_DEV_PASSWORDS.delete(prev);
    DEFAULT_DEV_PASSWORDS.set(next, pw);
  }
}

export function setLocalDevUserBanned(userId: string, banned: boolean): void {
  assertDevModeAllowed();
  if (banned) BANNED_DEV_USERS.add(userId);
  else BANNED_DEV_USERS.delete(userId);
}

export function resolveLocalDevActorFromCookie(cookieVal: string | undefined): ActorContext | null {
  assertDevModeAllowed();
  if (!cookieVal) return null;
  const [userId, sig] = cookieVal.split(".");
  if (!userId || !sig) return null;
  const expected = crypto.createHmac("sha256", DEV_PREVIEW_SECRET).update(userId).digest("hex");
  if (sig !== expected) return null;
  if (BANNED_DEV_USERS.has(userId)) return null;
  const profile = devTables.profiles?.find((p) => p.id === userId);
  if (!profile) return null;
  const status = String(profile.employment_status) as EmploymentStatus;
  const acctStatus = String(profile.account_status ?? "active");
  if (
    Boolean(profile.archived_at) ||
    status === "inactive" ||
    status === "exited" ||
    status === "invited" ||
    acctStatus === "disabled" ||
    acctStatus === "suspended" ||
    acctStatus === "revoked" ||
    acctStatus === "not_created"
  ) {
    return null;
  }

  return {
    userId: String(profile.id), employeeCode: profile.employee_code ? String(profile.employee_code) : null,
    email: String(profile.email),
    fullName: String(profile.full_name),
    role: profile.role as AppRole,
    teamId: (profile.team_id as string | null) ?? null,
    reportingManagerId: (profile.reporting_manager_id as string | null) ?? null,
    employmentStatus: status,
    accountStatus: acctStatus as never,
    mustChangePassword: Boolean(profile.must_change_password)
  };
}


/** Mirror of trg_work_items_review_guard (migrations 0031 + 0032) for direct writes. */
function devWorkReviewGuard(next: Row, prev: Row | null, actorId: string | null = null): { message: string; code: string } | null {
  if (!prev) {
    next.review_required = Boolean(next.review_required);
    next.review_status = next.review_required ? "pending_submission" : "not_required";
    next.submission_version = 0;
    next.approved_by = null;
    next.approved_at = null;
    if (next.review_required && next.list_key === "done") {
      return { message: "Work that needs review cannot be created as done.", code: "23514" };
    }
    if (next.review_required && next.reviewer_id && next.reviewer_id === next.owner_id) {
      return { message: "The reviewer can't be the person doing the work.", code: "23514" };
    }
    return null;
  }
  for (const col of ["review_status", "submission_version", "approved_by", "approved_at"]) {
    if ((next[col] ?? null) !== (prev[col] ?? null)) {
      return { message: "Review status can only change through submit / review actions.", code: "42501" };
    }
  }
  if (actorId) {
    const actor = (devTables.profiles ?? []).find((p) => p.id === actorId);
    const settingsChanged =
      Boolean(next.review_required) !== Boolean(prev.review_required) || (next.reviewer_id ?? null) !== (prev.reviewer_id ?? null);
    if (settingsChanged && actorId !== prev.created_by && actor?.role !== "admin") {
      return { message: "Only the person who assigned this work can change its review settings.", code: "42501" };
    }
    if (prev.review_required && prev.review_status === "submitted") {
      const frozen = ["reviewer_id", "title", "description", "checklist", "attachment_ids", "acceptance_criteria", "list_key", "archived_at"];
      if (frozen.some((k) => JSON.stringify(next[k] ?? null) !== JSON.stringify(prev[k] ?? null))) {
        return { message: "This work is waiting for review and can't be changed until the reviewer decides.", code: "23514" };
      }
    }
  }
  if (next.review_required && next.reviewer_id && next.reviewer_id === next.owner_id) {
    return { message: "The reviewer can't be the person doing the work.", code: "23514" };
  }
  if (Boolean(next.review_required) !== Boolean(prev.review_required)) {
    if (Number(prev.submission_version ?? 0) > 0) {
      return { message: "Review requirement cannot change after work was submitted.", code: "23514" };
    }
    next.review_status = next.review_required ? "pending_submission" : "not_required";
  }
  if (next.review_required && next.list_key === "done" && next.review_status !== "approved") {
    return { message: "This work needs reviewer approval before it can be marked done.", code: "23514" };
  }
  if (next.review_required && prev.review_status === "approved" && next.list_key !== "done") {
    next.review_status = "pending_submission";
    next.approved_by = null;
    next.approved_at = null;
  }
  return null;
}

type DevRpcResult = { data: unknown; error: { message: string; code: string } | null };

function devRpcError(message: string, code: string): DevRpcResult {
  return { data: null, error: { message, code } };
}

/** In-memory mirror of the 0031 review functions (same checks, same error codes). */
function devWorkReviewRpc(fnName: string, params: Record<string, unknown>, actorId: string | null): DevRpcResult {
  const actor = actorId ? (devTables.profiles ?? []).find((p) => p.id === actorId) : undefined;
  if (!actor || (actor.employment_status !== "active" && actor.employment_status !== "on_notice")) {
    return devRpcError("Your account is not active.", "42501");
  }
  const item = (devTables.work_items ?? []).find((w) => w.id === params.p_work_item_id);
  if (!item || item.archived_at) return devRpcError("Work item not found.", "P0002");
  const subs = (devTables.work_item_submissions ??= []);
  const now = nowIso();
  const notify = (recipient: unknown, eventType: string, title: string, message: string) =>
    (devTables.notifications ??= []).push({
      id: crypto.randomUUID(),
      recipient_id: recipient,
      category: "reviews",
      event_type: eventType,
      title,
      message,
      entity_type: "work_item",
      entity_id: item.id,
      action_url: `/board?item=${String(item.id)}`,
      is_read: false,
      read_at: null,
      created_at: now
    });
  const activity = (body: string) =>
    (devTables.work_item_activity ??= []).push({
      id: crypto.randomUUID(),
      work_item_id: item.id,
      author_id: actorId,
      kind: "event",
      body,
      edited_at: null,
      created_at: now
    });
  const version = Number(item.submission_version ?? 0);

  if (fnName === "work_item_submit_for_review") {
    if (item.owner_id !== actorId) return devRpcError("Only the assigned employee can submit this work.", "42501");
    if (!item.review_required) return devRpcError("This work does not need review; mark it done instead.", "23514");
    if (version !== Number(params.p_expected_version)) {
      return devRpcError("This work changed since you opened it. Reload and try again.", "40001");
    }
    if (item.review_status !== "pending_submission" && item.review_status !== "changes_requested") {
      return devRpcError(`This work is already ${String(item.review_status).replace(/_/g, " ")} and cannot be submitted now.`, "23514");
    }
    const open = (Array.isArray(item.checklist) ? (item.checklist as Array<{ done?: boolean }>) : []).filter((c) => !c.done).length;
    if (open > 0) return devRpcError(`Complete all ${open} open checklist item(s) before submitting.`, "23514");
    const files = Array.isArray(params.p_attachment_ids) ? (params.p_attachment_ids as unknown[]).map(String) : [];
    if (files.some((f) => !(devTables.files ?? []).some((x) => x.id === f && x.owner_id === actorId))) {
      return devRpcError("You can only attach files you uploaded.", "42501");
    }
    const sub = {
      id: crypto.randomUUID(),
      work_item_id: item.id,
      version: version + 1,
      submitted_by: actorId,
      note: typeof params.p_note === "string" && params.p_note.trim() ? params.p_note.trim() : null,
      attachment_ids: Array.isArray(params.p_attachment_ids) ? params.p_attachment_ids : [],
      submitted_at: now,
      decision: "pending",
      decided_by: null,
      decided_at: null,
      feedback: null,
      rating: null,
      revision_due_date: null
    };
    subs.push(sub);
    Object.assign(item, {
      review_status: "submitted",
      submission_version: sub.version,
      list_key: "waiting",
      version: Number(item.version ?? 1) + 1,
      updated_at: now
    });
    activity(`Submitted version ${sub.version} for review`);
    notify(item.reviewer_id, "work.submitted", "Work submitted for review", `"${String(item.title)}" (version ${sub.version}) is waiting for your review.`);
    (devTables.audit_log ??= []).push({
      id: crypto.randomUUID(),
      actor_id: actorId,
      actor_role: actor.role,
      action: "work.review_submitted",
      entity_type: "work_item",
      entity_id: item.id,
      reason: sub.note,
      before_data: null,
      after_data: { version: sub.version, attachments: files.length },
      ip_address: null,
      user_agent: null,
      created_at: now
    });
    return { data: sub, error: null };
  }

  const decision = String(params.p_decision ?? "");
  if (!["approved", "changes_requested", "rejected"].includes(decision)) return devRpcError("Unknown review decision.", "22023");
  if (item.reviewer_id !== actorId && actor.role !== "admin") {
    return devRpcError("Only the assigned reviewer or an Admin can review this work.", "42501");
  }
  if (item.owner_id === actorId) return devRpcError("You cannot review your own submission.", "42501");
  const p = Number(params.p_version);
  const sub = subs.find((x) => x.work_item_id === item.id && Number(x.version) === p);
  if (!sub) return devRpcError(`Submission version ${p} not found.`, "P0002");
  if (sub.decision !== "pending" || version !== p || item.review_status !== "submitted") {
    return devRpcError(`This submission was already reviewed (${String(sub.decision).replace(/_/g, " ")}).`, "40001");
  }
  const feedback = typeof params.p_feedback === "string" && params.p_feedback.trim() ? params.p_feedback.trim() : null;
  if (decision !== "approved" && (!feedback || feedback.length < 10)) {
    return devRpcError("Explain what needs to change (at least 10 characters).", "23514");
  }
  const revisionDue = decision === "changes_requested" ? ((params.p_revision_due_date as string | null) ?? null) : null;
  Object.assign(sub, {
    decision,
    decided_by: actorId,
    decided_at: now,
    feedback,
    rating: params.p_rating ?? null,
    revision_due_date: revisionDue
  });
  Object.assign(item, {
    review_status: decision,
    list_key: decision === "approved" ? "done" : decision === "changes_requested" ? "in_progress" : "blocked",
    completed_at: decision === "approved" ? now : null,
    approved_by: decision === "approved" ? actorId : null,
    approved_at: decision === "approved" ? now : null,
    due_date: revisionDue ?? item.due_date,
    version: Number(item.version ?? 1) + 1,
    updated_at: now
  });
  const verb = decision === "approved" ? "Approved" : decision === "changes_requested" ? "Requested changes on" : "Rejected";
  activity(`${verb} version ${p}${feedback ? `: ${feedback.slice(0, 500)}` : ""}`);
  notify(
    item.owner_id,
    `work.${decision}`,
    decision === "approved" ? "Work approved" : decision === "changes_requested" ? "Changes requested" : "Work rejected",
    `"${String(item.title)}" version ${p}: ${decision.replace(/_/g, " ")}`
  );
  (devTables.audit_log ??= []).push({
    id: crypto.randomUUID(),
    actor_id: actorId,
    actor_role: actor.role,
    action: `work.review_${decision}`,
    entity_type: "work_item",
    entity_id: item.id,
    reason: feedback,
    before_data: null,
    after_data: { version: p, rating: params.p_rating ?? null },
    created_at: now
  });
  return { data: sub, error: null };
}

/**
 * `actorId` stands in for auth.uid() in RPCs that read it server-side
 * (the work review functions from migration 0031).
 */
export function createLocalDevSupabaseShim(actorId: string | null = null): SupabaseClient {
  assertDevModeAllowed();

  const makeQueryBuilder = (tableName: string) => {
    const resolvedTable = tableName === "v_client_attribution" ? "clients" : tableName;
    const filters: Array<(row: Row) => boolean> = [];
    const orders: Array<{ col: string; asc: boolean }> = [];
    let rangeStart = 0;
    let rangeEnd = Infinity;
    let limitCount = Infinity;
    let wantCount = false;
    let headOnly = false;
    let mode: "select" | "insert" | "update" | "upsert" | "delete" = "select";
    let mutationPayload: unknown = null;
    let wantSingle: "none" | "single" | "maybe" = "none";
    // Embedded relations from the select string, e.g. "client:clients!inner(id, name)".
    let embeds: Array<{ alias: string; table: string }> = [];

    // Mimics PostgREST many-to-one embedding: alias -> related row via `<alias>_id`
    // (or `<singular table>_id`, e.g. opening:job_openings -> job_opening_id).
    const relatedRow = (row: Row, alias: string, table: string): Row | null => {
      const fk = [`${alias}_id`, `${table.replace(/s$/, "")}_id`].find((k) => k in row);
      const id = fk ? row[fk] : undefined;
      if (id == null) return null;
      return (devTables[table] ?? []).find((t) => t.id === id) ?? null;
    };
    // Filter values support "alias.column" paths on embedded relations.
    const getVal = (row: Row, col: string): unknown => {
      const dot = col.indexOf(".");
      if (dot < 0) return row[col];
      const alias = col.slice(0, dot);
      const embed = embeds.find((e) => e.alias === alias);
      const rel = embed ? relatedRow(row, alias, embed.table) : null;
      return rel ? rel[col.slice(dot + 1)] : undefined;
    };
    const withEmbeds = (row: Row): Row => {
      if (embeds.length === 0) return row;
      const out: Row = { ...row };
      for (const e of embeds) {
        const rel = relatedRow(row, e.alias, e.table);
        out[e.alias] = rel ? { ...rel } : null;
      }
      return out;
    };

    const execute = async () => {
      const rows = (devTables[resolvedTable] ??= []);

      if (mode === "insert") {
        const items = Array.isArray(mutationPayload) ? mutationPayload : [mutationPayload];
        for (const rawItem of items) {
          const item = rawItem as Row;
          if (resolvedTable === "leads" && item.duplicate_fingerprint) {
            if (rows.some((r) => r.duplicate_fingerprint === item.duplicate_fingerprint)) {
              return { data: null, error: { message: "duplicate key violates unique constraint uq_leads_fingerprint", code: "23505" }, count: 0 };
            }
          }
          if (resolvedTable === "profiles" && item.email) {
            if (rows.some((r) => String(r.email).toLowerCase() === String(item.email).toLowerCase())) {
              return { data: null, error: { message: "duplicate key violates unique constraint profiles_email_key", code: "23505" }, count: 0 };
            }
          }
          if (resolvedTable === "profiles" && item.employee_code) {
            if (rows.some((r) => String(r.employee_code).toUpperCase() === String(item.employee_code).toUpperCase())) {
              return { data: null, error: { message: "duplicate key violates unique constraint profiles_employee_code_key", code: "23505" }, count: 0 };
            }
          }
          if (resolvedTable === "teams" && (item.code || item.name)) {
            if (rows.some((r) => String(r.code).toUpperCase() === String(item.code).toUpperCase() || String(r.name).toLowerCase() === String(item.name).toLowerCase())) {
              return { data: null, error: { message: "duplicate team code or name", code: "23505" }, count: 0 };
            }
          }
          if (resolvedTable === "activities" && item.duplicate_fingerprint) {
            if (rows.some((r) => r.duplicate_fingerprint === item.duplicate_fingerprint)) {
              return { data: null, error: { message: "duplicate activity", code: "23505" }, count: 0 };
            }
          }
        }
        const inserted = items.map((item) => {
          const rec: Row = {
            id: (item as Row).id ?? crypto.randomUUID(),
            created_at: nowIso(),
            updated_at: nowIso(),
            ...(item as Row)
          };
          if (tableName === "leads" && !rec.lead_code) {
            rec.lead_code = `ESP-L-${String(rows.length + 1).padStart(6, "0")}`;
          }
          if (tableName === "clients" && !rec.client_code) {
            rec.client_code = `ESP-C-${String(rows.length + 1).padStart(6, "0")}`;
          }
          if (tableName === "deals" && !rec.deal_code) {
            rec.deal_code = `ESP-D-${String(rows.length + 1).padStart(6, "0")}`;
          }
          if (tableName === "projects" && !rec.project_code) {
            rec.project_code = `ESP-P-${String(rows.length + 1).padStart(6, "0")}`;
          }
          if (tableName === "profiles" && !rec.employee_code) {
            rec.employee_code = `ESP-E-${String(rows.length + 1).padStart(4, "0")}`;
          }
          if (tableName === "work_items") devWorkReviewGuard(rec, null);
          rows.push(rec);
          return rec;
        });
        const data = wantSingle !== "none" ? (inserted[0] ?? null) : inserted;
        return { data, error: null, count: inserted.length };
      }

      if (mode === "update") {
        const matched = rows.filter((r) => filters.every((fn) => fn(r)));
        for (const row of matched) {
          if (tableName === "work_items") {
            const next = { ...row, ...(mutationPayload as Row) };
            const guardError = devWorkReviewGuard(next, row, actorId);
            if (guardError) return { data: null, error: guardError, count: 0 };
            Object.assign(row, next, { updated_at: nowIso() });
            continue;
          }
          Object.assign(row, mutationPayload as Row, { updated_at: nowIso() });
        }
        const data = wantSingle !== "none" ? (matched[0] ?? null) : matched;
        return { data, error: null, count: matched.length };
      }

      if (mode === "delete") {
        const removed: Row[] = [];
        for (let i = rows.length - 1; i >= 0; i--) {
          const row = rows[i]!;
          if (filters.every((fn) => fn(row))) {
            removed.unshift(row);
            rows.splice(i, 1);
          }
        }
        const data = wantSingle !== "none" ? (removed[0] ?? null) : removed;
        return { data, error: null, count: removed.length };
      }

      if (mode === "upsert") {
        const items = Array.isArray(mutationPayload) ? mutationPayload : [mutationPayload];
        const upserted: Row[] = [];
        for (const raw of items) {
          const item = raw as Row;
          const existing = rows.find(
            (r) =>
              (item.id && r.id === item.id) ||
              (item.key && r.key === item.key) ||
              (item.user_id && item.work_date && r.user_id === item.user_id && r.work_date === item.work_date) ||
              (resolvedTable === "employee_private" && item.employee_id && r.employee_id === item.employee_id) ||
              (resolvedTable === "user_workspace_preferences" && item.user_id && r.user_id === item.user_id) ||
              (resolvedTable === "employee_status_state" && item.user_id && r.user_id === item.user_id) ||
              (resolvedTable === "attendance_records" && item.user_id && item.attendance_date && r.user_id === item.user_id && r.attendance_date === item.attendance_date) ||
              (resolvedTable === "company_holidays" && item.holiday_date && r.holiday_date === item.holiday_date) ||
              (resolvedTable === "work_schedules" && item.code && String(r.code).toUpperCase() === String(item.code).toUpperCase()) ||
              (resolvedTable === "job_execution_history" && item.run_key && r.run_key === item.run_key) ||
              (resolvedTable === "kpi_snapshots" && r.user_id === item.user_id && r.kpi_code === item.kpi_code && r.period === item.period && r.period_start === item.period_start) ||
              (resolvedTable === "performance_snapshots" && r.user_id === item.user_id && r.period_type === item.period_type && r.period_start === item.period_start) ||
              (resolvedTable === "client_services" && item.client_id && item.deal_id && item.service_name && r.client_id === item.client_id && r.deal_id === item.deal_id && r.service_name === item.service_name) ||
              (resolvedTable === "client_terms" && item.client_id && item.deal_id && r.client_id === item.client_id && r.deal_id === item.deal_id)
          );
          if (existing) {
            Object.assign(existing, item, { updated_at: nowIso() });
            upserted.push(existing);
          } else {
            const rec: Row = { id: item.id ?? crypto.randomUUID(), created_at: nowIso(), updated_at: nowIso(), ...item };
            rows.push(rec);
            upserted.push(rec);
          }
        }
        const data = wantSingle !== "none" ? (upserted[0] ?? null) : upserted;
        return { data, error: null, count: upserted.length };
      }

      let matched = rows.filter((r) => filters.every((fn) => fn(r)));
      if (orders.length > 0) {
        matched = [...matched].sort((a, b) => {
          for (const { col, asc } of orders) {
            const av = String(a[col] ?? "");
            const bv = String(b[col] ?? "");
            const cmp = asc ? av.localeCompare(bv) : bv.localeCompare(av);
            if (cmp !== 0) return cmp;
          }
          return 0;
        });
      }
      const total = matched.length;
      const sliced = matched.slice(rangeStart, Math.min(rangeEnd + 1, rangeStart + limitCount));

      if (headOnly) {
        return { data: null, error: null, count: total };
      }
      if (wantSingle === "single") {
        return sliced[0]
          ? { data: withEmbeds(sliced[0]), error: null, count: wantCount ? total : undefined }
          : { data: null, error: { message: "Row not found", code: "PGRST116" } };
      }
      if (wantSingle === "maybe") {
        return { data: sliced[0] ? withEmbeds(sliced[0]) : null, error: null, count: wantCount ? total : undefined };
      }
      return { data: sliced.map(withEmbeds), error: null, count: total };
    };

    const builder: Record<string, unknown> = {
      select: (cols?: string, opts?: { count?: string; head?: boolean }) => {
        if (mode === "select" && cols) {
          embeds = [...cols.matchAll(/(\w+):(\w+)(?:!\w+)?\(/g)].map((m) => ({ alias: m[1]!, table: m[2]! }));
        }
        if (opts?.count) wantCount = true;
        if (opts?.head) headOnly = true;
        return builder;
      },
      insert: (payload: unknown) => {
        mode = "insert";
        mutationPayload = payload;
        return builder;
      },
      update: (payload: unknown) => {
        mode = "update";
        mutationPayload = payload;
        return builder;
      },
      upsert: (payload: unknown) => {
        mode = "upsert";
        mutationPayload = payload;
        return builder;
      },
      delete: () => {
        mode = "delete";
        return builder;
      },
      eq: (col: string, val: unknown) => {
        filters.push((r) => getVal(r, col) === val);
        return builder;
      },
      ilike: (col: string, pattern: string) => {
        const needle = pattern.replace(/%/g, "").toLowerCase();
        filters.push((r) => {
          const raw = String(getVal(r, col) ?? "").toLowerCase();
          if (pattern.startsWith("%") && pattern.endsWith("%")) return raw.includes(needle);
          if (pattern.startsWith("%")) return raw.endsWith(needle);
          if (pattern.endsWith("%")) return raw.startsWith(needle);
          return raw === needle;
        });
        return builder;
      },
      neq: (col: string, val: unknown) => {
        filters.push((r) => getVal(r, col) !== val);
        return builder;
      },
      in: (col: string, vals: unknown[]) => {
        filters.push((r) => vals.includes(getVal(r, col)));
        return builder;
      },
      gte: (col: string, val: string) => {
        filters.push((r) => { const v = getVal(r, col); return v != null && String(v) >= val; }); // NULL never matches a range filter (Postgres semantics)
        return builder;
      },
      lte: (col: string, val: string) => {
        filters.push((r) => { const v = getVal(r, col); return v != null && String(v) <= val; }); // NULL never matches a range filter (Postgres semantics)
        return builder;
      },
      lt: (col: string, val: string) => {
        filters.push((r) => { const v = getVal(r, col); return v != null && String(v) < val; }); // NULL never matches a range filter (Postgres semantics)
        return builder;
      },
      gt: (col: string, val: string) => {
        filters.push((r) => { const v = getVal(r, col); return v != null && String(v) > val; }); // NULL never matches a range filter (Postgres semantics)
        return builder;
      },
      not: (col: string, op: string, val: unknown) => {
        if (op === "is" && val === null) {
          filters.push((r) => getVal(r, col) !== null && getVal(r, col) !== undefined);
        } else if (op === "in" && typeof val === "string") {
          const inner = val.trim().replace(/^\(/, "").replace(/\)$/, "");
          const list = inner
            .split(",")
            .map((v) => v.trim().replace(/^["']|["']$/g, ""))
            .filter(Boolean);
          filters.push((r) => !list.includes(String(getVal(r, col) ?? "")));
        }
        return builder;
      },
      is: (col: string, val: unknown) => {
        filters.push((r) => (getVal(r, col) ?? null) === val);
        return builder;
      },
      or: (expr: string) => {
        const parts: string[] = [];
        let depth = 0;
        let start = 0;
        for (let i = 0; i < expr.length; i++) {
          const ch = expr[i];
          if (ch === "(") depth += 1;
          else if (ch === ")" && depth > 0) depth -= 1;
          else if (ch === "," && depth === 0) {
            parts.push(expr.slice(start, i));
            start = i + 1;
          }
        }
        parts.push(expr.slice(start));

        filters.push((r) =>
          parts.some((p) => {
            const firstDot = p.indexOf(".");
            const secondDot = firstDot >= 0 ? p.indexOf(".", firstDot + 1) : -1;
            if (firstDot < 0 || secondDot < 0) return false;
            const col = p.slice(0, firstDot);
            const op = p.slice(firstDot + 1, secondDot);
            const raw = p.slice(secondDot + 1);
            if (op === "eq") return String(r[col] ?? "") === raw;
            if (op === "in") {
              const vals = raw
                .replace(/^\(|\)$/g, "")
                .split(",")
                .map((v) => v.trim().replace(/^["']|["']$/g, ""))
                .filter(Boolean);
              return vals.includes(String(r[col] ?? ""));
            }
            if (op === "ilike") {
              const needle = raw.replace(/%/g, "").toLowerCase();
              return String(r[col] ?? "").toLowerCase().includes(needle);
            }
            return false;
          })
        );
        return builder;
      },
      order: (col: string, opts?: { ascending?: boolean }) => {
        orders.push({ col, asc: opts?.ascending !== false });
        return builder;
      },
      range: (from: number, to: number) => {
        rangeStart = from;
        rangeEnd = to;
        return builder;
      },
      limit: (n: number) => {
        limitCount = n;
        return builder;
      },
      single: () => {
        wantSingle = "single";
        return execute();
      },
      maybeSingle: () => {
        wantSingle = "maybe";
        return execute();
      },
      then: (resolve: (val: unknown) => void, reject?: (err: unknown) => void) =>
        execute().then(resolve, reject)
    };

    return builder;
  };

  return {
    from: (table: string) => makeQueryBuilder(table),
    rpc: async (fnName: string, params: Record<string, unknown> = {}) => {
      if (fnName === "rpc_revoke_user_sessions") {
        return { data: 1, error: null };
      }
      if (fnName === "work_item_submit_for_review" || fnName === "work_item_review_decide") {
        return devWorkReviewRpc(fnName, params, actorId);
      }
      if (fnName === "rpc_accept_client_transfer") {
        const transferId = String(params.p_transfer_id || "");
        const actorId = String(params.p_actor_id || "");
        const transfer = (devTables.client_transfers ?? []).find((t) => t.id === transferId);
        if (!transfer) return { data: null, error: { message: "Transfer record not found" } };
        if (transfer.status !== "pending_acceptance") {
          return { data: null, error: { message: `Transfer is in status ${transfer.status}, expected pending_acceptance` } };
        }
        const lead = (devTables.leads ?? []).find((l) => l.id === transfer.lead_id);
        if (!lead) return { data: null, error: { message: "Lead record not found" } };
        if (lead.current_handler_id !== transfer.from_handler_id) {
          return { data: null, error: { message: "Lead ownership changed concurrently; transfer is no longer valid" } };
        }
        const recipient = (devTables.profiles ?? []).find((p) => p.id === transfer.to_handler_id);
        const actor = (devTables.profiles ?? []).find((p) => p.id === actorId);
        if (!recipient || !actor) return { data: null, error: { message: "Actor or recipient profile missing" } };
        if (actor.employment_status !== "active" && actor.employment_status !== "on_notice") {
          return { data: null, error: { message: "Actor account is not active" } };
        }
        if (transfer.to_handler_id !== actorId && actor.role !== "admin" && actor.role !== "ops_manager") {
          return { data: null, error: { message: "Only the requested recipient or Admin/Ops Manager can accept this transfer" } };
        }
        if (recipient.employment_status !== "active" && recipient.employment_status !== "on_notice") {
          return { data: null, error: { message: "Recipient account is not active" } };
        }
        if (!["manager", "bdm", "sales", "ops_manager", "admin"].includes(String(recipient.role))) {
          return { data: null, error: { message: `Recipient role ${recipient.role} is not eligible to receive client ownership` } };
        }
        const prevHandler = lead.current_handler_id;
        const prevTeam = lead.team_id;
        const newTeam = transfer.to_team_id ?? recipient.team_id ?? lead.team_id;
        lead.current_handler_id = transfer.to_handler_id;
        lead.team_id = newTeam;
        lead.updated_at = nowIso();
        for (const client of devTables.clients ?? []) {
          if (client.lead_id === lead.id) {
            client.current_handler_id = transfer.to_handler_id;
            client.team_id = newTeam;
            client.updated_at = nowIso();
          }
        }
        transfer.status = "accepted";
        transfer.accepted_by = actorId;
        transfer.accepted_at = nowIso();
        transfer.updated_at = nowIso();
        (devTables.lead_assignments ??= []).push({
          id: crypto.randomUUID(),
          lead_id: lead.id,
          client_id: transfer.client_id ?? null,
          previous_handler_id: prevHandler,
          new_handler_id: transfer.to_handler_id,
          previous_team_id: prevTeam,
          new_team_id: newTeam,
          transfer_id: transfer.id,
          assigned_by: actorId,
          assignment_reason: transfer.reason,
          is_override: Boolean(transfer.is_admin_override),
          created_by: actorId,
          created_at: nowIso()
        });
        (devTables.audit_log ??= []).push({
          id: crypto.randomUUID(),
          actor_id: actorId,
          actor_role: actor.role,
          action: "transfer.accepted",
          entity_type: "client_transfer",
          entity_id: transfer.id,
          reason: transfer.reason,
          before_data: { current_handler_id: prevHandler, status: "pending_acceptance" },
          after_data: { current_handler_id: transfer.to_handler_id, status: "accepted" },
          created_at: nowIso()
        });
        return {
          data: {
            transfer_id: transfer.id,
            lead_id: lead.id,
            client_id: transfer.client_id,
            new_handler_id: transfer.to_handler_id,
            new_team_id: newTeam
          },
          error: null
        };
      }
      if (fnName === "rpc_activate_client_onboarding") {
        const clientId = String(params.p_client_id || "");
        const dealId = String(params.p_deal_id || "");
        const actorId = String(params.p_actor_id || "");
        const gstin = String(params.p_gstin || "").trim();
        const billingAddress = String(params.p_billing_address || "").trim();
        const deliveryContactId = String(params.p_delivery_contact_id || "");
        const actor = (devTables.profiles ?? []).find((p) => p.id === actorId);
        if (!actor || (actor.employment_status !== "active" && actor.employment_status !== "on_notice")) {
          return { data: null, error: { message: "Actor account is not active" } };
        }
        if (!["admin", "ops_manager", "bdm", "sales", "manager"].includes(String(actor.role))) {
          return { data: null, error: { message: `Role ${actor.role} is not authorized to finalize client onboarding` } };
        }
        const client = (devTables.clients ?? []).find((c) => c.id === clientId);
        if (!client) return { data: null, error: { message: "Client record not found" } };
        if (client.status === "active" && ["awaiting_handover", "completed"].includes(String(client.onboarding_status))) {
          return { data: null, error: { message: `Client ${client.client_code} is already commercially activated` } };
        }
        const deal = (devTables.deals ?? []).find((d) => d.id === dealId && d.client_id === clientId);
        if (!deal || deal.stage !== "won") {
          return { data: null, error: { message: "Final onboarding requires a Won deal belonging to this client" } };
        }
        const svcCount = (devTables.client_services ?? []).filter((s) => s.client_id === clientId && s.deal_id === dealId).length;
        if (svcCount === 0) {
          return { data: null, error: { message: "At least one standard or custom service must be confirmed before activation" } };
        }
        const termsCount = (devTables.client_terms ?? []).filter((t) => t.client_id === clientId && t.deal_id === dealId).length;
        if (termsCount === 0) {
          return { data: null, error: { message: "Terms acceptance must be recorded before client activation" } };
        }
        client.status = "active";
        client.onboarding_status = "awaiting_handover";
        if (gstin) client.gstin = gstin;
        if (billingAddress) client.billing_address = billingAddress;
        client.onboarded_by = actorId;
        client.onboarded_at = nowIso();
        client.delivery_contact_id = deliveryContactId;
        client.updated_at = nowIso();
        return {
          data: {
            client_id: clientId,
            client_code: client.client_code,
            status: "active",
            onboarding_status: "awaiting_handover"
          },
          error: null
        };
      }
      // ---- Aggregate RPCs (mirror migration 0010; the dev store has no RLS, so
      // scoping comes only from the explicit parameters, as in the services) ----
      const optEq = (row: Row, col: string, val: unknown) => val == null || row[col] === val;
      const idList = (v: unknown) => new Set(Array.isArray(v) ? (v as unknown[]).map(String) : []);

      if (fnName === "rpc_deal_stage_summary") {
        const groups = new Map<string, { stage: string; deal_count: number; total_value_paise: number }>();
        for (const d of devTables.deals ?? []) {
          if (d.archived_at) continue;
          if (!optEq(d, "owner_id", params.p_owner_id) || !optEq(d, "team_id", params.p_team_id)) continue;
          const key = String(d.stage);
          const g = groups.get(key) ?? { stage: key, deal_count: 0, total_value_paise: 0 };
          g.deal_count += 1;
          g.total_value_paise += Number(d.value_paise || 0);
          groups.set(key, g);
        }
        return { data: Array.from(groups.values()), error: null };
      }
      if (fnName === "rpc_lead_upload_totals") {
        const totals = { total_rows: 0, valid_rows: 0, duplicate_rows: 0, failed_rows: 0 };
        for (const u of devTables.lead_uploads ?? []) {
          if (!optEq(u, "uploader_id", params.p_uploader_id)) continue;
          totals.total_rows += Number(u.total_rows || 0);
          totals.valid_rows += Number(u.valid_rows || 0);
          totals.duplicate_rows += Number(u.duplicate_rows || 0);
          totals.failed_rows += Number(u.failed_rows || 0);
        }
        return { data: [totals], error: null };
      }
      if (fnName === "rpc_lead_source_summary") {
        const groups = new Map<string, { lead_source: string; total: number; hot: number; warm: number; cold: number }>();
        for (const l of devTables.leads ?? []) {
          if (l.archived_at) continue;
          if (!optEq(l, "current_handler_id", params.p_handler_id) || !optEq(l, "team_id", params.p_team_id)) continue;
          const key = String(l.lead_source || "unknown");
          const g = groups.get(key) ?? { lead_source: key, total: 0, hot: 0, warm: 0, cold: 0 };
          g.total += 1;
          if (l.status === "hot") g.hot += 1;
          else if (l.status === "warm") g.warm += 1;
          else g.cold += 1;
          groups.set(key, g);
        }
        return { data: Array.from(groups.values()), error: null };
      }
      if (fnName === "rpc_call_stats_by_performer") {
        const ids = idList(params.p_performer_ids);
        const groups = new Map<string, { performer_id: string; calls: number; connected: number }>();
        for (const a of devTables.activities ?? []) {
          if (a.activity_type !== "call" || !ids.has(String(a.performer_id))) continue;
          const key = String(a.performer_id);
          const g = groups.get(key) ?? { performer_id: key, calls: 0, connected: 0 };
          g.calls += 1;
          if (a.call_outcome === "connected" || a.call_outcome === "interested") g.connected += 1;
          groups.set(key, g);
        }
        return { data: Array.from(groups.values()), error: null };
      }
      if (fnName === "rpc_won_deals_by_owner") {
        const ids = idList(params.p_owner_ids);
        const groups = new Map<string, { owner_id: string; deals_won: number; won_value_paise: number }>();
        for (const d of devTables.deals ?? []) {
          if (d.stage !== "won" || !ids.has(String(d.owner_id))) continue;
          const key = String(d.owner_id);
          const g = groups.get(key) ?? { owner_id: key, deals_won: 0, won_value_paise: 0 };
          g.deals_won += 1;
          g.won_value_paise += Number(d.value_paise || 0);
          groups.set(key, g);
        }
        return { data: Array.from(groups.values()), error: null };
      }
      if (fnName === "rpc_existing_lead_fingerprints") {
        const wanted = idList(params.p_fingerprints);
        if (wanted.size > 1000) return { data: null, error: { message: "At most 1000 fingerprints per call" } };
        const data = (devTables.leads ?? [])
          .filter((l) => l.duplicate_fingerprint && wanted.has(String(l.duplicate_fingerprint)))
          .map((l) => ({ duplicate_fingerprint: String(l.duplicate_fingerprint) }));
        return { data, error: null };
      }
      if (fnName === "rpc_sales_work_stats") {
        const empId = params.p_employee_id ? String(params.p_employee_id) : null;
        const teamId = params.p_team_id ? String(params.p_team_id) : null;
        const fromIso = params.p_from_date ? String(params.p_from_date) : null;
        const toIso = params.p_to_date ? String(params.p_to_date) : null;
        const teamMemberIds = teamId
          ? new Set((devTables.profiles ?? []).filter((p) => p.team_id === teamId).map((p) => String(p.id)))
          : null;

        const uploads = { total_rows: 0, valid_rows: 0, duplicate_rows: 0, failed_rows: 0 };
        for (const u of devTables.lead_uploads ?? []) {
          if (empId && u.uploader_id !== empId) continue;
          if (teamMemberIds && !teamMemberIds.has(String(u.uploader_id))) continue;
          uploads.total_rows += Number(u.total_rows || 0);
          uploads.valid_rows += Number(u.valid_rows || 0);
          uploads.duplicate_rows += Number(u.duplicate_rows || 0);
          uploads.failed_rows += Number(u.failed_rows || 0);
        }

        const stageGroups = new Map<string, { stage: string; deal_count: number; total_value_paise: number }>();
        for (const d of devTables.deals ?? []) {
          if (d.archived_at) continue;
          if ((empId && d.owner_id !== empId) || (teamId && d.team_id !== teamId)) continue;
          const k = String(d.stage);
          const g = stageGroups.get(k) ?? { stage: k, deal_count: 0, total_value_paise: 0 };
          g.deal_count += 1;
          g.total_value_paise += Number(d.value_paise || 0);
          stageGroups.set(k, g);
        }

        let leadsTotal = 0;
        let leadsHot = 0;
        for (const l of devTables.leads ?? []) {
          if (l.archived_at) continue;
          if (empId && l.original_generator_id !== empId) continue;
          if (teamId && l.team_id !== teamId) continue;
          leadsTotal += 1;
          if (l.status === "hot") leadsHot += 1;
        }

        let clientsCount = 0;
        for (const c of devTables.clients ?? []) {
          if (c.archived_at) continue;
          if (empId && c.original_generator_id !== empId) continue;
          if (teamId && c.team_id !== teamId) continue;
          clientsCount += 1;
        }

        let calls = 0;
        let connected = 0;
        let unanswered = 0;
        let followUps = 0;
        for (const a of devTables.activities ?? []) {
          if (empId && a.performer_id !== empId) continue;
          if (teamMemberIds && !teamMemberIds.has(String(a.performer_id))) continue;
          const w = String(a.work_at || "");
          if (fromIso && w < fromIso) continue;
          if (toIso && w > toIso) continue;
          if (a.activity_type === "call") {
            calls += 1;
            if (a.call_outcome === "connected" || a.call_outcome === "interested") connected += 1;
            if (a.call_outcome === "no_answer") unanswered += 1;
          } else if (a.activity_type === "follow_up") {
            followUps += 1;
          }
        }

        let meetingsScheduled = 0;
        let meetingsCompleted = 0;
        for (const m of devTables.meetings ?? []) {
          if (empId && m.organizer_id !== empId) continue;
          if (teamMemberIds && !teamMemberIds.has(String(m.organizer_id))) continue;
          const s = String(m.scheduled_at || "");
          if (fromIso && s < fromIso) continue;
          if (toIso && s > toIso) continue;
          meetingsScheduled += 1;
          if (m.status === "completed") meetingsCompleted += 1;
        }

        let proposalsSent = 0;
        for (const p of devTables.proposals ?? []) {
          if (p.archived_at) continue;
          if (p.status === "draft") continue;
          if (empId && p.uploaded_by !== empId) continue;
          if (teamMemberIds && !teamMemberIds.has(String(p.uploaded_by))) continue;
          proposalsSent += 1;
        }

        return {
          data: {
            uploads,
            deal_stages: Array.from(stageGroups.values()),
            leads: { total: leadsTotal, hot: leadsHot },
            clients: clientsCount,
            activities: { calls, connected, unanswered, follow_ups: followUps },
            meetings: { scheduled: meetingsScheduled, completed: meetingsCompleted },
            proposals_sent: proposalsSent
          },
          error: null
        };
      }
      if (fnName === "rpc_hr_dashboard_summary") {
        const profiles = { total: 0, active: 0, on_notice: 0, exited: 0 };
        for (const p of devTables.profiles ?? []) {
          profiles.total += 1;
          if (p.employment_status === "active") profiles.active += 1;
          else if (p.employment_status === "on_notice") profiles.on_notice += 1;
          else if (p.employment_status === "exited") profiles.exited += 1;
        }
        let openJobs = 0;
        for (const j of devTables.job_openings ?? []) {
          if (j.status === "open") openJobs += 1;
        }
        const candidates = { applied: 0, screening: 0, interview: 0, offer: 0, joined: 0, rejected: 0 };
        for (const c of devTables.candidates ?? []) {
          if (c.archived_at) continue;
          const st = String(c.stage) as keyof typeof candidates;
          if (st in candidates) candidates[st] += 1;
        }
        return {
          data: {
            profiles,
            open_job_openings: openJobs,
            candidates
          },
          error: null
        };
      }

      return { data: null, error: { message: `Unsupported local dev RPC ${fnName}` } };
    }
  } as unknown as SupabaseClient;
}
