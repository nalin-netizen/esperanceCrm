import crypto from "node:crypto";
import { assertActiveActor, requirePermission } from "@ba/authorization";
import { storeGeneratedPrivatePdf } from "@ba/integrations";
import { AppError, buildStructuredPdf, formatInrFromPaise, toIstDateString } from "@ba/utils";
import { AuditService } from "./audit.service";
import { assertValidUuid, LIST_LIMIT, type ServiceContext, unwrapSupabaseError } from "./base";
import { NotificationService } from "./notification.service";

function applyTemplateVariables(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) => vars[key] ?? `{{${key}}}`);
}

export class HrLettersAndPoliciesService {
  static async listLetterTemplates(ctx: ServiceContext, includeArchived = false) {
    requirePermission(ctx.actor, "hr_letter:manage");
    let query = ctx.db
      .from("hr_letter_templates")
      .select("*")
      .order("title", { ascending: true });
    if (!includeArchived) {
      query = query.eq("is_active", true);
    }
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load HR letter templates");
  }

  static async createLetterTemplate(
    ctx: ServiceContext,
    input: {
      code: string;
      letterType: string;
      title: string;
      subjectTemplate: string;
      bodyTemplate: string;
      requiresAcknowledgement?: boolean;
      headerEnabled?: boolean;
      footerEnabled?: boolean;
      showLogo?: boolean;
      showSignatory?: boolean;
      category?: string;
    }
  ) {
    requirePermission(ctx.actor, "template:manage");
    const code = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "-");
    const matches = Array.from(input.bodyTemplate.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)).map((m) => m[1]);
    const res = await ctx.db
      .from("hr_letter_templates")
      .insert({
        code,
        letter_type: input.letterType,
        category: input.category ?? "General",
        title: input.title.trim(),
        subject_template: input.subjectTemplate.trim(),
        body_template: input.bodyTemplate.trim(),
        variables: Array.from(new Set(matches)),
        requires_acknowledgement: input.requiresAcknowledgement ?? true,
        header_enabled: input.headerEnabled ?? true,
        footer_enabled: input.footerEnabled ?? true,
        show_logo: input.showLogo ?? true,
        show_signatory: input.showSignatory ?? true,
        status: "approved",
        version_number: 1,
        approved_by: ctx.actor.userId,
        approved_at: new Date().toISOString(),
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to save letter template");
  }

  static async updateLetterTemplate(
    ctx: ServiceContext,
    templateId: string,
    input: {
      title?: string;
      letterType?: string;
      subjectTemplate?: string;
      bodyTemplate?: string;
      requiresAcknowledgement?: boolean;
      headerEnabled?: boolean;
      footerEnabled?: boolean;
      showLogo?: boolean;
      showSignatory?: boolean;
      status?: "draft" | "approved" | "archived";
      isActive?: boolean;
    }
  ) {
    requirePermission(ctx.actor, "template:manage");
    assertValidUuid(templateId, "template");
    const curRes = await ctx.db.from("hr_letter_templates").select("*").eq("id", templateId).single();
    const cur = unwrapSupabaseError<Record<string, unknown>>(curRes, "Template not found");

    const nextBody = input.bodyTemplate?.trim() ?? String(cur.body_template ?? "");
    const matches = Array.from(nextBody.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)).map((m) => m[1]);
    const nowIso = new Date().toISOString();

    const patch: Record<string, unknown> = {
      version_number: Number(cur.version_number ?? 1) + 1,
      updated_by: ctx.actor.userId
    };
    if (input.title !== undefined) patch.title = input.title.trim();
    if (input.letterType !== undefined) patch.letter_type = input.letterType;
    if (input.subjectTemplate !== undefined) patch.subject_template = input.subjectTemplate.trim();
    if (input.bodyTemplate !== undefined) {
      patch.body_template = nextBody;
      patch.variables = Array.from(new Set(matches));
    }
    if (input.requiresAcknowledgement !== undefined) patch.requires_acknowledgement = input.requiresAcknowledgement;
    if (input.headerEnabled !== undefined) patch.header_enabled = input.headerEnabled;
    if (input.footerEnabled !== undefined) patch.footer_enabled = input.footerEnabled;
    if (input.showLogo !== undefined) patch.show_logo = input.showLogo;
    if (input.showSignatory !== undefined) patch.show_signatory = input.showSignatory;
    if (input.status !== undefined) {
      patch.status = input.status;
      if (input.status === "approved") {
        patch.approved_by = ctx.actor.userId;
        patch.approved_at = nowIso;
        patch.is_active = true;
      } else if (input.status === "archived") {
        patch.is_active = false;
      }
    }
    if (input.isActive !== undefined) patch.is_active = input.isActive;

    const upd = await ctx.db
      .from("hr_letter_templates")
      .update(patch)
      .eq("id", templateId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(upd, "Unable to update letter template");
    await AuditService.record(ctx, {
      action: "hr.letter_template_updated",
      entityType: "hr_letter_template",
      entityId: templateId,
      afterData: { version_number: patch.version_number, status: patch.status ?? cur.status }
    });
    return updated;
  }

  static async duplicateLetterTemplate(ctx: ServiceContext, templateId: string) {
    requirePermission(ctx.actor, "template:manage");
    assertValidUuid(templateId, "template");
    const curRes = await ctx.db.from("hr_letter_templates").select("*").eq("id", templateId).single();
    const cur = unwrapSupabaseError<Record<string, unknown>>(curRes, "Template not found");
    const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
    const ins = await ctx.db
      .from("hr_letter_templates")
      .insert({
        code: `${String(cur.code)}-COPY-${suffix}`,
        letter_type: cur.letter_type,
        title: `${String(cur.title)} (Copy)`,
        subject_template: cur.subject_template,
        body_template: cur.body_template,
        variables: cur.variables ?? [],
        requires_acknowledgement: cur.requires_acknowledgement ?? true,
        header_enabled: cur.header_enabled ?? true,
        footer_enabled: cur.footer_enabled ?? true,
        show_logo: cur.show_logo ?? true,
        show_signatory: cur.show_signatory ?? true,
        status: "draft",
        version_number: 1,
        is_active: true,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    return unwrapSupabaseError(ins, "Unable to duplicate letter template");
  }

  static async listLetters(ctx: ServiceContext, employeeId?: string) {
    const scope = requirePermission(ctx.actor, "hr_letter:read");
    let query = ctx.db
      .from("hr_letters")
      .select("*, employee:profiles!hr_letters_employee_id_fkey(id, employee_code, full_name, designation, department)")
      .order("created_at", { ascending: false })
      .limit(LIST_LIMIT);
    if (scope === "own") {
      query = query.eq("employee_id", ctx.actor.userId).in("status", ["issued", "acknowledged"]);
    } else if (employeeId) {
      assertValidUuid(employeeId, "employee");
      query = query.eq("employee_id", employeeId);
    }
    const res = await query;
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load HR letters");
  }

  static async generateLetterDraft(
    ctx: ServiceContext,
    input: {
      employeeId: string;
      templateId?: string | null;
      letterType?: string;
      title?: string;
      subjectOverride?: string;
      bodyOverride?: string;
      mergeOverrides?: Record<string, string>;
    }
  ) {
    requirePermission(ctx.actor, "hr_letter:manage");
    assertValidUuid(input.employeeId, "employee");

    const [empRes, compRes, companyRes] = await Promise.all([
      ctx.db
        .from("profiles")
        .select("id, employee_code, full_name, designation, department, joining_date, probation_end_date, exit_date, notice_period_days, reporting_manager_id")
        .eq("id", input.employeeId)
        .single(),
      ctx.db
        .from("employee_compensation")
        .select("annual_ctc_paise")
        .eq("employee_id", input.employeeId)
        .eq("is_active", true)
        .maybeSingle(),
      ctx.db
        .from("company_document_settings")
        .select("company_legal_name, brand_name, office_address, official_email, website, authorized_signatory_name, authorized_signatory_title")
        .limit(1)
        .maybeSingle()
    ]);
    const emp = unwrapSupabaseError<Record<string, unknown>>(empRes, "Employee not found");
    const co = (companyRes.data ?? {}) as Record<string, unknown>;

    let managerName = "Reporting Manager";
    if (emp.reporting_manager_id) {
      const mRes = await ctx.db.from("profiles").select("full_name").eq("id", String(emp.reporting_manager_id)).maybeSingle();
      if (mRes.data?.full_name) managerName = String(mRes.data.full_name);
    }

    let template: Record<string, unknown> | null = null;
    if (input.templateId) {
      assertValidUuid(input.templateId, "template");
      const tRes = await ctx.db.from("hr_letter_templates").select("*").eq("id", input.templateId).single();
      template = unwrapSupabaseError<Record<string, unknown>>(tRes, "Letter template not found");
    }

    const vars: Record<string, string> = {
      company_name: String(co.company_legal_name ?? "Esperance Tech Pvt. Ltd."),
      brand_name: String(co.brand_name ?? "Esperance"),
      company_address: String(co.office_address ?? "Sky City Building, 13th Floor, Unit 1306, Office A204, Gachibowli, Hyderabad 500032"),
      official_email: String(co.official_email ?? "hello@theesperance.com"),
      company_website: String(co.website ?? "theesperance.com"),
      authorized_signatory_name: String(co.authorized_signatory_name ?? "Authorized Signatory"),
      authorized_signatory_title: String(co.authorized_signatory_title ?? "Human Resources"),
      employee_name: String(emp.full_name),
      employee_code: String(emp.employee_code),
      designation: String(emp.designation ?? "Team Member"),
      department: String(emp.department ?? "General"),
      work_location: "Hyderabad",
      reporting_manager: managerName,
      joining_date: String(emp.joining_date ?? toIstDateString()),
      probation_end_date: String(emp.probation_end_date ?? "As per policy"),
      exit_date: String(emp.exit_date ?? toIstDateString()),
      effective_date: toIstDateString(),
      notice_period_days: String(emp.notice_period_days ?? 30),
      ctc_inr: compRes.data?.annual_ctc_paise ? formatInrFromPaise(Number(compRes.data.annual_ctc_paise)) : "As agreed",
      ...(input.mergeOverrides ?? {})
    };

    const rawSubject = input.subjectOverride?.trim() || String(template?.subject_template ?? input.title ?? "HR Official Communication");
    const rawBody = input.bodyOverride?.trim() || String(template?.body_template ?? "");
    if (rawBody.length < 10) {
      throw new AppError("VALIDATION_ERROR", "Letter body content is required.", 400);
    }

    const renderedSubject = applyTemplateVariables(rawSubject, vars);
    const renderedBody = applyTemplateVariables(rawBody, vars);
    const letterNum = `LTR-${toIstDateString().replace(/-/g, "")}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

    const ins = await ctx.db
      .from("hr_letters")
      .insert({
        letter_number: letterNum,
        employee_id: input.employeeId,
        template_id: input.templateId ?? null,
        letter_type: input.letterType || String(template?.letter_type ?? "custom"),
        title: input.title?.trim() || String(template?.title ?? renderedSubject),
        rendered_subject: renderedSubject,
        rendered_body: renderedBody,
        merge_data: vars,
        status: "draft",
        requires_acknowledgement: Boolean(template?.requires_acknowledgement ?? true),
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    const created = unwrapSupabaseError(ins, "Unable to generate HR letter draft");
    await AuditService.record(ctx, {
      action: "hr.letter_drafted",
      entityType: "hr_letter",
      entityId: String(created.id),
      afterData: { employee_id: input.employeeId, letter_number: letterNum }
    });
    return created;
  }

  static async transitionLetter(
    ctx: ServiceContext,
    letterId: string,
    action: "approve" | "issue" | "acknowledge" | "revoke",
    note?: string | null
  ) {
    assertValidUuid(letterId, "HR letter");
    const curRes = await ctx.db
      .from("hr_letters")
      .select("*, employee:profiles!hr_letters_employee_id_fkey(id, employee_code, full_name, designation, department)")
      .eq("id", letterId)
      .single();
    const cur = unwrapSupabaseError<Record<string, unknown>>(curRes, "HR letter not found");
    const nowIso = new Date().toISOString();

    if (action === "acknowledge") {
      assertActiveActor(ctx.actor);
      if (String(cur.employee_id) !== ctx.actor.userId) {
        throw new AppError("FORBIDDEN", "Only the recipient employee can digitally acknowledge this letter.", 403);
      }
      if (cur.status !== "issued") {
        throw new AppError("INVALID_STATE", "Only issued letters can be acknowledged.", 409);
      }
      const upd = await ctx.db
        .from("hr_letters")
        .update({
          status: "acknowledged",
          acknowledged_by: ctx.actor.userId,
          acknowledged_at: nowIso,
          acknowledgement_note: note?.trim() || "Digitally acknowledged via EOS"
        })
        .eq("id", letterId)
        .select("*")
        .single();
      const updated = unwrapSupabaseError(upd, "Unable to acknowledge HR letter");
      await AuditService.record(ctx, { action: "hr.letter_acknowledged", entityType: "hr_letter", entityId: letterId });
      return updated;
    }

    requirePermission(ctx.actor, "hr_letter:manage");

    if (action === "approve") {
      const upd = await ctx.db
        .from("hr_letters")
        .update({ status: "approved", approved_by: ctx.actor.userId, approved_at: nowIso })
        .eq("id", letterId)
        .select("*")
        .single();
      return unwrapSupabaseError(upd, "Unable to approve letter");
    }

    if (action === "revoke") {
      const upd = await ctx.db
        .from("hr_letters")
        .update({ status: "revoked" })
        .eq("id", letterId)
        .select("*")
        .single();
      return unwrapSupabaseError(upd, "Unable to revoke letter");
    }

    // Issue letter -> compile official PDF into Cloudflare R2
    const emp = (cur.employee ?? {}) as Record<string, unknown>;
    const mergeData = (cur.merge_data ?? {}) as Record<string, string>;
    const letterNum = String(cur.letter_number);
    const coRes = await ctx.db
      .from("company_document_settings")
      .select("company_legal_name, office_address, official_email, website, authorized_signatory_name, authorized_signatory_title")
      .limit(1)
      .maybeSingle();
    const co = (coRes.data ?? {}) as Record<string, string>;
    const pdfBytes = buildStructuredPdf({
      companyName: String(co.company_legal_name ?? mergeData.company_name ?? "Esperance Tech Pvt. Ltd."),
      companySubtitle: `Human Resources · Official Correspondence · ${String(co.website ?? "theesperance.com")}`,
      documentTitle: String(cur.title).toUpperCase(),
      referenceLabel: `Ref: ${letterNum}`,
      metadataPairs: [
        { label: "Employee Name", value: String(emp.full_name ?? "") },
        { label: "Employee ID", value: String(emp.employee_code ?? "") },
        { label: "Designation", value: String(emp.designation ?? "-") },
        { label: "Issue Date", value: toIstDateString() }
      ],
      paragraphs: [String(cur.rendered_subject), "", ...String(cur.rendered_body).split(/\n{2,}/)],
      footerLines: [
        `${String(co.company_legal_name ?? "Esperance")} · ${String(co.office_address ?? "Hyderabad")}`,
        `Issued digitally via EOS · Ref: ${letterNum} · ${String(co.authorized_signatory_name ?? "Authorized Signatory")}`
      ]
    });

    const stored = await storeGeneratedPrivatePdf({
      db: ctx.db,
      actorId: ctx.actor.userId,
      ownerId: String(cur.employee_id),
      scope: "hr_confidential",
      entityType: "hr_letter",
      entityId: letterId,
      subfolder: "letters",
      filename: `${letterNum}.pdf`,
      bytes: pdfBytes
    });

    const upd = await ctx.db
      .from("hr_letters")
      .update({
        status: "issued",
        r2_file_key: stored.objectKey,
        file_id: stored.fileId,
        approved_by: cur.approved_by ?? ctx.actor.userId,
        approved_at: cur.approved_at ?? nowIso,
        issued_by: ctx.actor.userId,
        issued_at: nowIso
      })
      .eq("id", letterId)
      .select("*")
      .single();
    const issued = unwrapSupabaseError(upd, "Unable to issue HR letter");

    await NotificationService.dispatch(ctx, {
      recipientId: String(cur.employee_id),
      category: "hr",
      eventType: "hr_letter_issued",
      title: `New HR Letter Issued: ${String(cur.title)}`,
      message: `Please review and download ${letterNum} in My HR.`,
      entityType: "hr_letter",
      entityId: letterId,
      actionPath: "/my-hr"
    });
    await AuditService.record(ctx, { action: "hr.letter_issued", entityType: "hr_letter", entityId: letterId });
    return issued;
  }

  static async listPoliciesWithAcknowledgements(ctx: ServiceContext) {
    assertActiveActor(ctx.actor);
    const [polRes, ackRes] = await Promise.all([
      ctx.db.from("company_policies").select("*").eq("is_active", true).order("title", { ascending: true }),
      ctx.db.from("policy_acknowledgements").select("*").eq("employee_id", ctx.actor.userId)
    ]);
    const policies = unwrapSupabaseError<Array<Record<string, unknown>>>({ data: polRes.data ?? [], error: polRes.error }, "Unable to load policies");
    const ackMap = new Map<string, Record<string, unknown>>();
    for (const a of (ackRes.data ?? []) as Array<Record<string, unknown>>) {
      ackMap.set(`${String(a.policy_id)}:${String(a.acknowledged_version)}`, a);
    }
    return policies.map((p) => {
      const ack = ackMap.get(`${String(p.id)}:${String(p.version)}`) ?? null;
      return { ...p, myAcknowledgement: ack };
    });
  }

  static async listAllPolicyAcknowledgements(ctx: ServiceContext) {
    requirePermission(ctx.actor, "policy:manage");
    const res = await ctx.db
      .from("policy_acknowledgements")
      .select("*, employee:profiles!policy_acknowledgements_employee_id_fkey(id, employee_code, full_name), policy:company_policies(id, code, title, version)")
      .order("acknowledged_at", { ascending: false })
      .limit(LIST_LIMIT);
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load policy acknowledgements");
  }

  static async createPolicy(
    ctx: ServiceContext,
    input: { code: string; title: string; category: string; version: string; summary?: string | null; contentMarkdown: string; requiresAcknowledgement?: boolean }
  ) {
    requirePermission(ctx.actor, "policy:manage");
    const code = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "-");
    const res = await ctx.db
      .from("company_policies")
      .insert({
        code,
        title: input.title.trim(),
        category: input.category,
        version: input.version.trim() || "1.0",
        summary: input.summary?.trim() || null,
        content_markdown: input.contentMarkdown.trim(),
        requires_acknowledgement: input.requiresAcknowledgement ?? true,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to create company policy");
  }

  static async acknowledgePolicy(ctx: ServiceContext, policyId: string, note?: string | null) {
    assertActiveActor(ctx.actor);
    assertValidUuid(policyId, "policy");
    const polRes = await ctx.db.from("company_policies").select("id, version").eq("id", policyId).single();
    const pol = unwrapSupabaseError<{ id: string; version: string }>(polRes, "Policy not found");
    const res = await ctx.db
      .from("policy_acknowledgements")
      .upsert(
        {
          policy_id: policyId,
          employee_id: ctx.actor.userId,
          acknowledged_version: pol.version,
          acknowledged_at: new Date().toISOString(),
          note: note?.trim() || "Acknowledged digitally"
        },
        { onConflict: "policy_id,employee_id,acknowledged_version" }
      )
      .select("*")
      .single();
    return unwrapSupabaseError(res, "Unable to acknowledge policy");
  }
}
