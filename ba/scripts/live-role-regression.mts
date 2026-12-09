/**
 * Live seven-role regression against a real Supabase project.
 *
 * Signs in as each temporary role test account, resolves the actor exactly as the
 * app does (AuthService.resolveActorFromToken + user-scoped RLS client), and drives
 * the real services: lead CRUD, prospect registration, client transfer approval/
 * acceptance, leave request/approval, attendance, cross-employee RLS, privilege
 * escalation, file access and dynamic permission overrides.
 *
 * Every record it creates is tagged "ZZ Audit" and is archived/cancelled at the end.
 *
 * Usage (PowerShell):
 *   $env:EOS_ENV_FILE="D:/Esperance/Fe/.env.local"; $env:EOS_ROLE_ACCOUNTS="<path to role_accounts.json>"
 *   npx tsx --tsconfig ba/tsconfig.json ba/scripts/live-role-regression.mts
 */
import { readFileSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const envFile = process.env.EOS_ENV_FILE;
if (envFile) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (m && m[1] && process.env[m[1]] === undefined) process.env[m[1]] = (m[2] ?? "").trim();
  }
}

type Role = "admin" | "ops_manager" | "manager" | "hr" | "sdr" | "bdm" | "sales";
const accounts = JSON.parse(readFileSync(String(process.env.EOS_ROLE_ACCOUNTS), "utf8")) as {
  users: Record<Role, { id: string; email: string; password: string }>;
  teamId: string;
};

const ba = await import("../src/index");
const { AuthService, LeadService, ClientService, TransferService, LeaveService, AttendanceService, FileService, PermissionService, PayrollService, getDefaultDashboardPath, createUserScopedSupabaseClient, createServiceRoleSupabaseClient, canPerform } = ba;
type Ctx = Parameters<typeof LeadService.createLead>[0];

const results: Array<{ area: string; check: string; ok: boolean; detail?: string }> = [];
function record(area: string, check: string, ok: boolean, detail?: string) {
  results.push({ area, check, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  [${area}] ${check}${detail ? ` — ${detail}` : ""}`);
}
async function expectOk<T>(area: string, check: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    const v = await fn();
    record(area, check, true);
    return v;
  } catch (e) {
    record(area, check, false, errText(e));
    return null;
  }
}
async function expectDenied(area: string, check: string, fn: () => Promise<unknown>, pattern = /forbidden|not authorized|denied|outside|only|cannot|not found|inaccessible|42501|policy|permission/i) {
  try {
    const v = await fn();
    record(area, check, false, `unexpectedly allowed: ${JSON.stringify(v)?.slice(0, 160)}`);
  } catch (e) {
    const t = errText(e);
    record(area, check, pattern.test(t), t);
  }
}
function errText(e: unknown): string {
  const err = e as { code?: string; message?: string; details?: unknown };
  return `${err.code ?? ""} ${err.message ?? String(e)}`.trim().slice(0, 220);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anon = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const svc = createServiceRoleSupabaseClient();

const ctxs = {} as Record<Role, Ctx>;
for (const role of Object.keys(accounts.users) as Role[]) {
  const acc = accounts.users[role];
  const authClient = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await authClient.auth.signInWithPassword({ email: acc.email, password: acc.password });
  if (error || !data.session) {
    record("auth", `${role} signs in`, false, error?.message);
    continue;
  }
  const actor = await AuthService.resolveActorFromToken(data.session.access_token);
  ctxs[role] = { actor, db: createUserScopedSupabaseClient(data.session.access_token) };
  record("auth", `${role} signs in and resolves role "${actor.role}"`, actor.role === role && actor.userId === acc.id);
  record("auth", `${role} lands on ${getDefaultDashboardPath(actor.role)}`, getDefaultDashboardPath(actor.role).includes("/dashboard"));
}
const U = accounts.users;
const stamp = Date.now().toString().slice(-6);

// ---------- Wrong password / disabled signup ----------
{
  const c = createClient(url, anon, { auth: { persistSession: false } });
  const bad = await c.auth.signInWithPassword({ email: U.sdr.email, password: "definitely-wrong-Pass1!" });
  record("auth", "wrong password rejected", Boolean(bad.error));
  const su = await c.auth.signUp({ email: `zz-audit-signup-${stamp}@esperance.test`, password: "Xx1!" + stamp + "abcdefgh" });
  record("auth", "public sign-up rejected", Boolean(su.error), su.error?.message);
}

// ---------- RLS: sensitive tables per role ----------
async function visible(ctx: Ctx, table: string, filter?: (q: any) => any) {
  let q = ctx.db.from(table).select("*", { count: "exact", head: true });
  if (filter) q = filter(q);
  const r = await q;
  return r.error ? -1 : (r.count ?? 0);
}
const nalinId = "fae646bd-96de-4a85-aaf2-25d464a3bfa1";
for (const role of ["sdr", "bdm", "sales", "manager", "ops_manager"] as Role[]) {
  const c = ctxs[role];
  if (!c) continue;
  record("rls", `${role} cannot read another employee's private data`, (await visible(c, "employee_private", (q) => q.neq("user_id", c.actor.userId))) <= 0);
  record("rls", `${role} cannot read others' compensation`, (await visible(c, "employee_compensation", (q) => q.neq("employee_id", c.actor.userId))) <= 0);
  record("rls", `${role} cannot read others' payslips`, (await visible(c, "payslips", (q) => q.neq("employee_id", c.actor.userId))) <= 0);
  if (role !== "ops_manager") record("rls", `${role} cannot read audit log`, (await visible(c, "audit_log")) <= 0);
  record("rls", `${role} cannot read Nalin's files`, (await visible(c, "files", (q) => q.eq("owner_id", nalinId))) <= 0);
}
for (const role of ["admin", "hr"] as Role[]) {
  const c = ctxs[role];
  if (c) record("rls", `${role} can read employee directory`, (await visible(c, "profiles")) >= 7);
}
if (ctxs.admin) record("rls", "admin can read audit log", (await visible(ctxs.admin, "audit_log")) > 0);

// ---------- Privilege escalation ----------
if (ctxs.sdr) {
  const c = ctxs.sdr;
  const r1 = await c.db.from("profiles").update({ role: "admin" }).eq("id", c.actor.userId).select("role");
  const after = await svc.from("profiles").select("role").eq("id", c.actor.userId).single();
  record("security", "sdr cannot promote self to admin", after.data?.role === "sdr", r1.error?.message ?? "no error returned");
  const r2 = await c.db.from("role_permissions").update({ scope: "all" }).eq("role", "sdr").select("id");
  record("security", "sdr cannot edit role_permissions", Boolean(r2.error) || (r2.data ?? []).length === 0, r2.error?.message);
  const r3 = await c.db.from("employee_permission_overrides").insert({ user_id: c.actor.userId, action: "payroll:read", mode: "allow", reason: "x" });
  record("security", "sdr cannot grant self permission override", Boolean(r3.error), r3.error?.message);
  await expectDenied("security", "sdr cannot list salary structures (service)", () => PayrollService.listEmployeeCompensations(c));
  await expectDenied("security", "sdr cannot grant overrides (service)", () =>
    PermissionService.upsertEmployeeOverride(c, c.actor.userId, { action: "payroll:read", mode: "allow", reason: "escalation attempt" }));
  const nalinFile = await svc.from("files").select("id").limit(1).maybeSingle();
  if (nalinFile.data) await expectDenied("files", "sdr cannot download another employee's file", () => FileService.requestDownloadUrl(c, nalinFile.data!.id));
}
if (ctxs.manager) {
  await expectDenied("security", "manager has no salary access", () => PayrollService.listEmployeeCompensations(ctxs.manager));
  record("security", "manager lacks payroll:read in matrix", !canPerform(ctxs.manager.actor, "payroll:read"));
}
if (ctxs.hr) await expectOk("payroll", "hr can list compensation", () => PayrollService.listEmployeeCompensations(ctxs.hr));

// ---------- Lead CRUD + scope ----------
let leadId: string | null = null;
if (ctxs.sdr) {
  const lead = await expectOk("crm", "sdr creates lead", () =>
    LeadService.createLead(ctxs.sdr, { companyName: `ZZ Audit Co ${stamp}`, contactName: "Audit Contact", email: `zz.audit.${stamp}@example.com`, leadSource: "audit", notes: "Temporary audit record" }));
  leadId = (lead as { id?: string } | null)?.id ?? null;
  if (leadId) {
    const persisted = await svc.from("leads").select("id, original_generator_id, current_handler_id, team_id").eq("id", leadId).single();
    record("crm", "lead persisted in Supabase with SDR as generator + handler", persisted.data?.original_generator_id === U.sdr.id && persisted.data?.current_handler_id === U.sdr.id, `team=${persisted.data?.team_id}`);
    await expectDenied("crm", "duplicate lead rejected", () =>
      LeadService.createLead(ctxs.sdr, { companyName: `ZZ Audit Co ${stamp}`, contactName: "Audit Contact", email: `zz.audit.${stamp}@example.com` }), /duplicate|exists|409/i);
    await expectOk("crm", "sdr updates lead", () =>
      LeadService.updateLead(ctxs.sdr, leadId!, { companyName: `ZZ Audit Co ${stamp}`, contactName: "Audit Contact Updated", email: `zz.audit.${stamp}@example.com`, notes: "updated" }));
    await expectOk("crm", "sdr reads own lead detail", () => LeadService.getLeadDetail(ctxs.sdr, leadId!));
    if (ctxs.manager) await expectOk("crm", "manager (team scope) reads team lead", () => LeadService.getLeadDetail(ctxs.manager, leadId!));
    if (ctxs.bdm) await expectDenied("crm", "bdm cannot read SDR's lead before transfer", () => LeadService.getLeadDetail(ctxs.bdm, leadId!));
    if (ctxs.sales) await expectDenied("crm", "sales cannot read SDR's lead", () => LeadService.getLeadDetail(ctxs.sales, leadId!));
    if (ctxs.hr) await expectDenied("crm", "hr cannot read leads", () => LeadService.getLeadDetail(ctxs.hr, leadId!));
    if (ctxs.sales) await expectDenied("crm", "sales cannot edit SDR's lead", () =>
      LeadService.updateLead(ctxs.sales, leadId!, { companyName: "Hijack Co", contactName: "Hijack Contact", email: "x@example.com" }));
    if (ctxs.ops_manager) await expectOk("crm", "ops_manager reads any lead", () => LeadService.getLeadDetail(ctxs.ops_manager, leadId!));
  }
}

// ---------- Prospect registration + transfer ----------
let clientId: string | null = null;
let transferId: string | null = null;
if (ctxs.sdr && leadId) {
  const reg = await expectOk("crm", "sdr registers prospect from lead", () =>
    ClientService.registerProspect(ctxs.sdr, { existingLeadId: leadId, companyName: `ZZ Audit Co ${stamp}`, contactPerson: "Audit Contact", email: `zz.audit.${stamp}@example.com`, interestedServices: ["Branding"], scopeSummary: "Temporary audit scope summary" }));
  clientId = (reg as { client?: { id?: string }; id?: string } | null)?.client?.id ?? (reg as { id?: string } | null)?.id ?? null;
  if (!clientId) {
    const c = await svc.from("clients").select("id").eq("lead_id", leadId).maybeSingle();
    clientId = c.data?.id ?? null;
  }
  record("crm", "client row exists for registered prospect", Boolean(clientId));

  const tr = await expectOk("transfer", "sdr requests transfer to bdm", () =>
    TransferService.initiateTransfer(ctxs.sdr, { leadId, clientId, toHandlerId: U.bdm.id, reason: "Qualified prospect handover (audit)" }));
  transferId = (tr as { id?: string } | null)?.id ?? null;
  if (transferId) {
    const st0 = await svc.from("client_transfers").select("status").eq("id", transferId).single();
    record("transfer", "transfer awaits manager approval (policy require_manager_approval)", /pending|manager/i.test(String(st0.data?.status)), String(st0.data?.status));
    if (ctxs.bdm && /manager/i.test(String(st0.data?.status))) {
      await expectDenied("transfer", "bdm cannot accept before manager approval", () => TransferService.acceptTransfer(ctxs.bdm, transferId!), /approv|pending|status|cannot|forbidden|invalid/i);
    }
    if (ctxs.sales) await expectDenied("transfer", "sales cannot approve transfer", () => TransferService.approveTransfer(ctxs.sales, transferId!));
    if (ctxs.manager) await expectOk("transfer", "manager approves transfer", () => TransferService.approveTransfer(ctxs.manager, transferId!));
    if (ctxs.sales) await expectDenied("transfer", "non-recipient (sales) cannot accept", () => TransferService.acceptTransfer(ctxs.sales, transferId!));
    if (ctxs.bdm) await expectOk("transfer", "bdm accepts transfer", () => TransferService.acceptTransfer(ctxs.bdm, transferId!));
    const after = await svc.from("leads").select("current_handler_id, original_generator_id").eq("id", leadId).single();
    record("transfer", "ownership moved to bdm", after.data?.current_handler_id === U.bdm.id);
    record("transfer", "original SDR attribution preserved", after.data?.original_generator_id === U.sdr.id);
    if (clientId) {
      const cl = await svc.from("clients").select("current_handler_id").eq("id", clientId).single();
      record("transfer", "client handler synced to bdm", cl.data?.current_handler_id === U.bdm.id, String(cl.data?.current_handler_id));
    }
    if (ctxs.bdm) await expectOk("crm", "bdm reads lead after transfer", () => LeadService.getLeadDetail(ctxs.bdm, leadId!));
    const notif = await svc.from("notifications").select("id", { count: "exact", head: true }).eq("recipient_id", U.bdm.id);
    record("notifications", "bdm received a notification", (notif.count ?? 0) > 0, `count=${notif.count}`);
  }
}

// ---------- Leave ----------
let leaveId: string | null = null;
if (ctxs.sdr) {
  const d = new Date(Date.now() + 40 * 86400000);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1);
  const day = d.toISOString().slice(0, 10);
  const lr = await expectOk("leave", "sdr applies for leave", () =>
    LeaveService.createLeaveRequest(ctxs.sdr, { leaveType: "casual", startDate: day, endDate: day, reason: "Audit test leave" }));
  leaveId = (lr as { id?: string } | null)?.id ?? null;
  if (leaveId) {
    await expectDenied("leave", "duplicate overlapping leave rejected", () =>
      LeaveService.createLeaveRequest(ctxs.sdr, { leaveType: "casual", startDate: day, endDate: day, reason: "dup" }), /overlap|already/i);
    if (ctxs.sales) await expectDenied("leave", "peer (sales) cannot approve", () => LeaveService.reviewLeaveRequest(ctxs.sales, leaveId!, { decision: "approve" }));
    await expectDenied("leave", "sdr cannot approve own leave", () => LeaveService.reviewLeaveRequest(ctxs.sdr, leaveId!, { decision: "approve" }));
    if (ctxs.manager) await expectOk("leave", "manager approves team leave", () => LeaveService.reviewLeaveRequest(ctxs.manager, leaveId!, { decision: "approve", reviewNotes: "audit" }));
    const st = await svc.from("leave_requests").select("status").eq("id", leaveId).single();
    record("leave", "leave status approved in Supabase", st.data?.status === "approved", String(st.data?.status));
  }
}

// ---------- Attendance ----------
if (ctxs.sales) {
  const c = ctxs.sales;
  await expectOk("attendance", "sales checks in", () => AttendanceService.checkIn(c, { workLocation: "in_office" }));
  await expectDenied("attendance", "double check-in rejected", () => AttendanceService.checkIn(c, { workLocation: "in_office" }), /already|checked/i);
  await expectOk("attendance", "start break", () => AttendanceService.startBreak(c, {}));
  await expectOk("attendance", "end break", () => AttendanceService.endBreak(c));
  await expectOk("attendance", "check out", () => AttendanceService.checkOut(c, {}));
  const sum = await expectOk("attendance", "today summary readable", () => AttendanceService.getMyTodaySummary(c));
  record("attendance", "summary has a record", Boolean(sum && (sum as { record?: unknown }).record !== undefined), JSON.stringify(sum)?.slice(0, 160));
  if (ctxs.sdr) record("rls", "sdr cannot read sales' attendance", (await visible(ctxs.sdr, "attendance_records", (q) => q.eq("user_id", U.sales.id))) <= 0);
  if (ctxs.manager) record("rls", "manager can read team member attendance", (await visible(ctxs.manager, "attendance_records", (q) => q.eq("user_id", U.sales.id))) > 0);
}

// ---------- Dynamic permissions ----------
if (ctxs.admin && ctxs.sales) {
  const before = canPerform(ctxs.sales.actor, "lead:create");
  await expectOk("permissions", "admin denies sales lead:create via override", () =>
    PermissionService.upsertEmployeeOverride(ctxs.admin, U.sales.id, { action: "lead:create", mode: "deny", reason: "audit dynamic permission test" }));
  const { data } = await createClient(url, anon, { auth: { persistSession: false } }).auth.signInWithPassword({ email: U.sales.email, password: U.sales.password });
  const refreshed = await AuthService.resolveActorFromToken(data.session!.access_token);
  const salesCtx = { actor: refreshed, db: createUserScopedSupabaseClient(data.session!.access_token) };
  record("permissions", "override takes effect on next request", before && !canPerform(refreshed, "lead:create"));
  await expectDenied("permissions", "backend rejects denied lead:create", () =>
    LeadService.createLead(salesCtx, { companyName: `ZZ Audit Denied ${stamp}`, contactName: "X", email: `zz.deny.${stamp}@example.com` }));
  await expectOk("permissions", "admin restores inherit", () =>
    PermissionService.upsertEmployeeOverride(ctxs.admin, U.sales.id, { action: "lead:create", mode: "inherit", reason: "audit cleanup" }));
  await expectDenied("permissions", "hr cannot grant overrides", () =>
    PermissionService.upsertEmployeeOverride(ctxs.hr, U.sales.id, { action: "payroll:read", mode: "allow", reason: "escalation" }));
}

// ---------- HR: ID card PDF -> R2 + Supabase metadata, owner vs peer access ----------
if (ctxs.hr && ctxs.sdr && ctxs.bdm) {
  const HrIdCardsService = ba.IdCardService;
  await expectDenied("hr", "sdr cannot generate ID cards", () => HrIdCardsService.generateOrReissueCard(ctxs.sdr, { employeeId: U.sdr.id }));
  const card = (await expectOk("hr", "hr generates ID card for sdr (PDF stored)", () =>
    HrIdCardsService.generateOrReissueCard(ctxs.hr, { employeeId: U.sdr.id, baseLocation: "Audit" }))) as Record<string, unknown> | null;
  const fileId = card?.pdf_file_id as string | undefined;
  if (card && fileId) {
    const meta = await svc.from("files").select("owner_id, bucket_scope, r2_object_key, checksum_sha256, status").eq("id", fileId).single();
    record("files", "ID card metadata owned by employee, hr_confidential scope, verified", meta.data?.owner_id === U.sdr.id && meta.data?.bucket_scope === "hr_confidential" && meta.data?.status === "verified", JSON.stringify(meta.data ?? meta.error?.message));
    const dl = (await expectOk("files", "sdr downloads own ID card", () => FileService.requestDownloadUrl(ctxs.sdr, fileId))) as { downloadUrl?: string } | null;
    const signed = dl?.downloadUrl;
    record("files", "signed URL is R2 and short-lived", Boolean(signed && /r2\.cloudflarestorage\.com/.test(signed) && /X-Amz-Expires=\d+/.test(signed)), signed ? new URL(signed).host : "none");
    if (signed) {
      const r = await fetch(signed);
      const bytes = Buffer.from(await r.arrayBuffer());
      const { createHash } = await import("node:crypto");
      record("files", "signed URL returns the PDF with matching checksum", r.ok && bytes.subarray(0, 4).toString() === "%PDF" && createHash("sha256").update(bytes).digest("hex") === meta.data?.checksum_sha256, `${r.status} ${bytes.length}B`);
    }
    await expectDenied("files", "bdm cannot download sdr's ID card", () => FileService.requestDownloadUrl(ctxs.bdm, fileId));
    const qr = card.qr_verification_token as string | undefined;
    if (qr) await expectOk("hr", "public QR verification resolves active card", () => HrIdCardsService.verifyQrTokenPublic(qr));
    await expectOk("hr", "hr revokes ID card", () => HrIdCardsService.revokeCard(ctxs.hr, String(card.id), "Audit test cleanup"));
  }
}

// ---------- Cleanup of business records created above ----------
if (leaveId && ctxs.sdr) await LeaveService.reviewLeaveRequest(ctxs.sdr, leaveId, { decision: "cancel", reviewNotes: "audit cleanup" }).catch((e) => console.log("cleanup leave:", errText(e)));
if (clientId && ctxs.admin) await ClientService.archiveClient(ctxs.admin, clientId, "Audit test cleanup").catch((e) => console.log("cleanup client:", errText(e)));
if (leadId && ctxs.admin) await LeadService.archiveLead(ctxs.admin, leadId, "Audit test cleanup").catch((e) => console.log("cleanup lead:", errText(e)));

const failed = results.filter((r) => !r.ok);
console.log(`\nSUMMARY: ${results.length - failed.length}/${results.length} passed`);
for (const f of failed) console.log(`  FAIL [${f.area}] ${f.check} — ${f.detail ?? ""}`);
process.exit(failed.length ? 1 : 0);
