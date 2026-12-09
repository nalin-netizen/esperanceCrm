import crypto from "node:crypto";
import { assertActiveActor, canPerform, getPermissionScope, requirePermission } from "@ba/authorization";
import { getServerEnv } from "@ba/config";
import { createServiceRoleSupabaseClient, isSupabaseConfigured, storeGeneratedPrivatePdf } from "@ba/integrations";
import {
  AppError,
  buildIdCardCr80Pdf,
  type IdCardRenderData,
  renderIdCardBackSvg,
  renderIdCardFrontSvg
} from "@ba/utils";
import { AuditService } from "./audit.service";
import { assertValidUuid, LIST_LIMIT, type ServiceContext, unwrapSupabaseError } from "./base";
import { NotificationService } from "./notification.service";

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

function assertHex(color: string | undefined, label: string): string | undefined {
  if (color === undefined) return undefined;
  const trimmed = color.trim();
  if (!HEX_COLOR_RE.test(trimmed)) {
    throw new AppError("VALIDATION_ERROR", `${label} must be a 6-digit hex color (e.g. #A3E635).`, 400);
  }
  return trimmed.toUpperCase();
}

function monthYearLabel(date: Date): string {
  const ist = new Date(date.getTime() + 330 * 60 * 1000);
  const mm = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = ist.getUTCFullYear();
  return `${mm}.${yyyy}`;
}

function addMonthsLabel(date: Date, months: number): string {
  const d = new Date(date);
  d.setUTCMonth(d.getUTCMonth() + Math.max(1, Math.min(120, months)));
  return monthYearLabel(d);
}

function extractCardNumber(empCode: string): string {
  const digits = empCode.match(/\d+/)?.[0];
  return digits ? digits.padStart(4, "0") : empCode.slice(0, 8);
}

function isExpiredLabel(validThruLabel: string): boolean {
  const m = validThruLabel.match(/^(\d{2})\.(\d{4})$/);
  if (!m) return false;
  const month = Number(m[1]);
  const year = Number(m[2]);
  const now = new Date(Date.now() + 330 * 60 * 1000);
  const curYear = now.getUTCFullYear();
  const curMonth = now.getUTCMonth() + 1;
  return year < curYear || (year === curYear && month < curMonth);
}

export interface CompanyDocumentSettingsInput {
  companyLegalName?: string;
  brandName?: string;
  registeredAddress?: string;
  officeAddress?: string;
  officialEmail?: string;
  officialPhone?: string | null;
  website?: string;
  registrationNumber?: string | null;
  authorizedSignatoryName?: string;
  authorizedSignatoryTitle?: string;
  primaryColor?: string;
  secondaryColor?: string;
  lightSurfaceColor?: string;
  cardTagline?: string;
  cardDisclaimer?: string;
  employeeIdPrefix?: string;
  employeeIdPadding?: number;
  headerText?: string | null;
  footerText?: string | null;
}

export class CompanySettingsService {
  static async getSettings(ctx: ServiceContext) {
    assertActiveActor(ctx.actor);
    const res = await ctx.db
      .from("company_document_settings")
      .select("*")
      .eq("singleton_key", "default")
      .maybeSingle();
    return res.data ?? {
      singleton_key: "default",
      company_legal_name: "Esperance Tech Pvt. Ltd.",
      brand_name: "Esperance",
      registered_address: "Sky City Building, 13th Floor, Unit 1306, Office A204, Gachibowli, Hyderabad 500032",
      office_address: "Sky City Building, 13th Floor, Unit 1306, Office A204, Gachibowli, Hyderabad 500032",
      official_email: "hello@theesperance.com",
      official_phone: "+91 40 0000 0000",
      website: "theesperance.com",
      authorized_signatory_name: "Human Resources",
      authorized_signatory_title: "Head of People Operations",
      primary_color: "#A3E635",
      secondary_color: "#11130E",
      light_surface_color: "#F5F5F0",
      card_tagline: "Become the brand buyers think of first.",
      card_disclaimer: "Property of Esperance. Wear visibly on premises. Non-transferable. Report loss immediately.",
      employee_id_prefix: "ESP-E-",
      employee_id_padding: 4
    };
  }

  static async updateSettings(ctx: ServiceContext, input: CompanyDocumentSettingsInput) {
    requirePermission(ctx.actor, "settings:manage");
    const patch: Record<string, unknown> = { updated_by: ctx.actor.userId };
    if (input.companyLegalName !== undefined) patch.company_legal_name = input.companyLegalName.trim();
    if (input.brandName !== undefined) patch.brand_name = input.brandName.trim();
    if (input.registeredAddress !== undefined) patch.registered_address = input.registeredAddress.trim();
    if (input.officeAddress !== undefined) patch.office_address = input.officeAddress.trim();
    if (input.officialEmail !== undefined) patch.official_email = input.officialEmail.trim();
    if (input.officialPhone !== undefined) patch.official_phone = input.officialPhone?.trim() || null;
    if (input.website !== undefined) patch.website = input.website.trim();
    if (input.registrationNumber !== undefined) patch.registration_number = input.registrationNumber?.trim() || null;
    if (input.authorizedSignatoryName !== undefined) patch.authorized_signatory_name = input.authorizedSignatoryName.trim();
    if (input.authorizedSignatoryTitle !== undefined) patch.authorized_signatory_title = input.authorizedSignatoryTitle.trim();
    if (input.primaryColor !== undefined) patch.primary_color = assertHex(input.primaryColor, "Primary color");
    if (input.secondaryColor !== undefined) patch.secondary_color = assertHex(input.secondaryColor, "Secondary color");
    if (input.lightSurfaceColor !== undefined) patch.light_surface_color = assertHex(input.lightSurfaceColor, "Light surface color");
    if (input.cardTagline !== undefined) patch.card_tagline = input.cardTagline.trim();
    if (input.cardDisclaimer !== undefined) patch.card_disclaimer = input.cardDisclaimer.trim();
    if (input.headerText !== undefined) patch.header_text = input.headerText?.trim() || null;
    if (input.footerText !== undefined) patch.footer_text = input.footerText?.trim() || null;
    if (input.employeeIdPrefix !== undefined) {
      const prefix = input.employeeIdPrefix.trim().toUpperCase();
      if (!/^[A-Z0-9-]{2,12}$/.test(prefix)) {
        throw new AppError("VALIDATION_ERROR", "Employee ID prefix must be 2–12 alphanumeric/hyphen characters (e.g. EMP- or ESP-E-).", 400);
      }
      patch.employee_id_prefix = prefix;
    }
    if (input.employeeIdPadding !== undefined) {
      const pad = Number(input.employeeIdPadding);
      if (!Number.isInteger(pad) || pad < 3 || pad > 8) {
        throw new AppError("VALIDATION_ERROR", "Employee ID padding must be between 3 and 8 digits.", 400);
      }
      patch.employee_id_padding = pad;
    }

    const res = await ctx.db
      .from("company_document_settings")
      .update(patch)
      .eq("singleton_key", "default")
      .select("*")
      .single();
    const updated = unwrapSupabaseError(res, "Unable to update company document settings");

    await AuditService.record(ctx, {
      action: "company.document_settings_updated",
      entityType: "company_document_settings",
      entityId: String(updated.id),
      afterData: {
        brand_name: updated.brand_name,
        employee_id_prefix: updated.employee_id_prefix,
        primary_color: updated.primary_color
      }
    });
    return updated;
  }
}

export interface IdCardTemplateUpdateInput {
  name?: string;
  orientation?: "portrait" | "landscape";
  primaryColor?: string;
  secondaryColor?: string;
  lightBgColor?: string;
  taglineText?: string;
  disclaimerText?: string;
  returnInstructions?: string;
  showBloodGroup?: boolean;
  showEmergencyContact?: boolean;
  showDepartment?: boolean;
  showJoiningDate?: boolean;
  showValidThru?: boolean;
  showQr?: boolean;
  showSignatory?: boolean;
  validityMonths?: number;
  isDefault?: boolean;
  isActive?: boolean;
}

export class IdCardService {
  static async listTemplates(ctx: ServiceContext) {
    requirePermission(ctx.actor, "id_card:generate");
    const res = await ctx.db
      .from("id_card_templates")
      .select("*")
      .eq("is_active", true)
      .order("is_default", { ascending: false })
      .order("name", { ascending: true });
    return unwrapSupabaseError({ data: res.data ?? [], error: res.error }, "Unable to load ID card templates");
  }

  static async createTemplate(
    ctx: ServiceContext,
    input: IdCardTemplateUpdateInput & { code: string; name: string }
  ) {
    requirePermission(ctx.actor, "id_card:manage_templates");
    const orientation = input.orientation === "landscape" ? "landscape" : "portrait";
    const code = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "-");
    if (input.isDefault) {
      await ctx.db.from("id_card_templates").update({ is_default: false }).eq("is_default", true);
    }
    const ins = await ctx.db
      .from("id_card_templates")
      .insert({
        code,
        name: input.name.trim(),
        orientation,
        width_mm: orientation === "landscape" ? 85.6 : 53.98,
        height_mm: orientation === "landscape" ? 53.98 : 85.6,
        primary_color: assertHex(input.primaryColor, "Primary color") ?? "#A3E635",
        secondary_color: assertHex(input.secondaryColor, "Secondary color") ?? "#11130E",
        light_bg_color: assertHex(input.lightBgColor, "Background color") ?? "#F5F5F0",
        tagline_text: input.taglineText?.trim() || "Become the brand buyers think of first.",
        disclaimer_text: input.disclaimerText?.trim() || "Property of Esperance. Wear visibly on premises. Non-transferable.",
        return_instructions: input.returnInstructions?.trim() || "IF FOUND, RETURN TO",
        show_blood_group: input.showBloodGroup ?? true,
        show_emergency_contact: input.showEmergencyContact ?? true,
        show_department: input.showDepartment ?? true,
        show_joining_date: input.showJoiningDate ?? false,
        show_valid_thru: input.showValidThru ?? true,
        show_qr: input.showQr ?? true,
        show_signatory: input.showSignatory ?? true,
        validity_months: Math.max(1, Math.min(120, Number(input.validityMonths ?? 24))),
        is_default: input.isDefault ?? false,
        created_by: ctx.actor.userId
      })
      .select("*")
      .single();
    return unwrapSupabaseError(ins, "Unable to create ID card template");
  }

  static async updateTemplate(ctx: ServiceContext, templateId: string, input: IdCardTemplateUpdateInput) {
    requirePermission(ctx.actor, "id_card:manage_templates");
    assertValidUuid(templateId, "ID card template");
    const curRes = await ctx.db.from("id_card_templates").select("*").eq("id", templateId).single();
    const cur = unwrapSupabaseError<Record<string, unknown>>(curRes, "ID card template not found");

    if (input.isDefault) {
      await ctx.db.from("id_card_templates").update({ is_default: false }).neq("id", templateId);
    }

    const orientation = input.orientation ?? (cur.orientation as "portrait" | "landscape");
    const patch: Record<string, unknown> = {
      version_number: Number(cur.version_number ?? 1) + 1
    };
    if (input.name !== undefined) patch.name = input.name.trim();
    if (input.orientation !== undefined) {
      patch.orientation = orientation;
      patch.width_mm = orientation === "landscape" ? 85.6 : 53.98;
      patch.height_mm = orientation === "landscape" ? 53.98 : 85.6;
    }
    if (input.primaryColor !== undefined) patch.primary_color = assertHex(input.primaryColor, "Primary color");
    if (input.secondaryColor !== undefined) patch.secondary_color = assertHex(input.secondaryColor, "Secondary color");
    if (input.lightBgColor !== undefined) patch.light_bg_color = assertHex(input.lightBgColor, "Background color");
    if (input.taglineText !== undefined) patch.tagline_text = input.taglineText.trim();
    if (input.disclaimerText !== undefined) patch.disclaimer_text = input.disclaimerText.trim();
    if (input.returnInstructions !== undefined) patch.return_instructions = input.returnInstructions.trim();
    if (input.showBloodGroup !== undefined) patch.show_blood_group = input.showBloodGroup;
    if (input.showEmergencyContact !== undefined) patch.show_emergency_contact = input.showEmergencyContact;
    if (input.showDepartment !== undefined) patch.show_department = input.showDepartment;
    if (input.showJoiningDate !== undefined) patch.show_joining_date = input.showJoiningDate;
    if (input.showValidThru !== undefined) patch.show_valid_thru = input.showValidThru;
    if (input.showQr !== undefined) patch.show_qr = input.showQr;
    if (input.showSignatory !== undefined) patch.show_signatory = input.showSignatory;
    if (input.validityMonths !== undefined) {
      patch.validity_months = Math.max(1, Math.min(120, Number(input.validityMonths)));
    }
    if (input.isDefault !== undefined) patch.is_default = input.isDefault;
    if (input.isActive !== undefined) patch.is_active = input.isActive;

    const upd = await ctx.db
      .from("id_card_templates")
      .update(patch)
      .eq("id", templateId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(upd, "Unable to update ID card template");

    await AuditService.record(ctx, {
      action: "hr.id_card_template_updated",
      entityType: "id_card_template",
      entityId: templateId,
      afterData: { name: updated.name, version_number: updated.version_number }
    });
    return updated;
  }

  static buildRenderPayload(input: {
    company: Record<string, unknown>;
    template: Record<string, unknown>;
    employee: Record<string, unknown>;
    priv?: Record<string, unknown> | null;
    cardNumber: string;
    issuedMonthLabel: string;
    validThruLabel: string;
    qrToken: string;
    baseLocation?: string | null;
    bloodGroupOverride?: string | null;
    emergencyPhoneOverride?: string | null;
    appOrigin?: string;
  }): IdCardRenderData {
    const publicOrigin =
      input.appOrigin || getServerEnv().NEXT_PUBLIC_APP_URL || "https://esperancecrm.work-ccb.workers.dev";
    const avatarFileId = input.employee.avatar_file_id ? String(input.employee.avatar_file_id) : null;
    return {
      brandName: String(input.company.brand_name ?? "Esperance"),
      companyLegalName: String(input.company.company_legal_name ?? "Esperance Tech Pvt. Ltd."),
      officeAddress: String(
        input.company.office_address ?? "Sky City Building, 13th Floor, Unit 1306, Office A204, Gachibowli, Hyderabad 500032"
      ),
      officialEmail: String(input.company.official_email ?? "hello@theesperance.com"),
      website: String(input.company.website ?? "theesperance.com"),
      authorizedSignatoryName: String(input.company.authorized_signatory_name ?? "Human Resources"),
      primaryColor: String(input.template.primary_color ?? input.company.primary_color ?? "#A3E635"),
      secondaryColor: String(input.template.secondary_color ?? input.company.secondary_color ?? "#11130E"),
      lightBgColor: String(input.template.light_bg_color ?? input.company.light_surface_color ?? "#F5F5F0"),
      orientation: input.template.orientation === "landscape" ? "landscape" : "portrait",
      taglineText: String(input.template.tagline_text ?? input.company.card_tagline ?? "Become the brand buyers think of first."),
      disclaimerText: String(
        input.template.disclaimer_text ??
          input.company.card_disclaimer ??
          "Property of Esperance. Wear visibly on premises. Non-transferable. Report loss immediately."
      ),
      returnInstructions: String(input.template.return_instructions ?? "IF FOUND, RETURN TO"),
      showBloodGroup: Boolean(input.template.show_blood_group ?? true),
      showEmergencyContact: Boolean(input.template.show_emergency_contact ?? true),
      showDepartment: Boolean(input.template.show_department ?? true),
      showValidThru: Boolean(input.template.show_valid_thru ?? true),
      showQr: Boolean(input.template.show_qr ?? true),
      showSignatory: Boolean(input.template.show_signatory ?? true),
      employeeName: String(input.employee.full_name ?? "Employee"),
      employeeCode: String(input.employee.employee_code ?? "ESP-E-0001"),
      designation: String(input.employee.designation ?? "Team Member"),
      department: String(input.employee.department ?? "Operations"),
      baseLocation: String(input.baseLocation ?? "Hyderabad"),
      cardNumber: input.cardNumber,
      issuedMonthLabel: input.issuedMonthLabel,
      validThruLabel: input.validThruLabel,
      bloodGroup: input.bloodGroupOverride ?? (input.priv?.blood_group ? String(input.priv.blood_group) : null),
      emergencyPhoneDisplay:
        input.emergencyPhoneOverride ??
        (input.priv?.emergency_contact_phone ? String(input.priv.emergency_contact_phone) : null),
      photoDataOrUrl: avatarFileId ? `/api/files/avatar?fileId=${encodeURIComponent(avatarFileId)}` : null,
      qrVerifyUrl: `${publicOrigin.replace(/\/$/, "")}/verify/card/${encodeURIComponent(input.qrToken)}`
    };
  }

  static async listCards(ctx: ServiceContext, employeeId?: string) {
    const scope = requirePermission(ctx.actor, "id_card:generate");
    let query = ctx.db
      .from("employee_id_cards")
      .select(
        "*, employee:profiles!employee_id_cards_employee_id_fkey(id, employee_code, full_name, designation, department, avatar_file_id, employment_status), template:id_card_templates!employee_id_cards_template_id_fkey(*)"
      )
      .order("issued_at", { ascending: false })
      .limit(LIST_LIMIT);

    if (scope === "own") {
      query = query.eq("employee_id", ctx.actor.userId);
    } else if (employeeId) {
      assertValidUuid(employeeId, "employee");
      query = query.eq("employee_id", employeeId);
    }

    const [cardsRes, company, templates] = await Promise.all([
      query,
      CompanySettingsService.getSettings(ctx),
      this.listTemplates(ctx)
    ]);
    const rows = unwrapSupabaseError<Array<Record<string, unknown>>>(
      { data: cardsRes.data ?? [], error: cardsRes.error },
      "Unable to load employee ID cards"
    );

    const companyRecord = company as Record<string, unknown>;
    return rows.map((row) => {
      const emp = (row.employee ?? {}) as Record<string, unknown>;
      const tpl = (row.template ?? {}) as Record<string, unknown>;
      const renderData = this.buildRenderPayload({
        company: companyRecord,
        template: tpl,
        employee: emp,
        cardNumber: String(row.card_number),
        issuedMonthLabel: String(row.issued_month_label),
        validThruLabel: String(row.valid_thru_label),
        qrToken: String(row.qr_verification_token),
        baseLocation: String(row.base_location ?? "Hyderabad"),
        bloodGroupOverride: row.blood_group ? String(row.blood_group) : null,
        emergencyPhoneOverride: row.emergency_phone_display ? String(row.emergency_phone_display) : null
      });
      return {
        ...row,
        frontSvg: renderIdCardFrontSvg(renderData),
        backSvg: renderIdCardBackSvg(renderData)
      };
    });
  }

  static async generateOrReissueCard(
    ctx: ServiceContext,
    input: {
      employeeId: string;
      templateId?: string | null;
      bloodGroup?: string | null;
      emergencyPhone?: string | null;
      baseLocation?: string | null;
      appOrigin?: string;
    }
  ) {
    if (getPermissionScope(ctx.actor, "id_card:generate") !== "all") {
      throw new AppError("FORBIDDEN", "Only authorized Admin or HR personnel can generate or reissue employee ID cards.", 403);
    }
    assertValidUuid(input.employeeId, "employee");

    const [empRes, privRes, company, existingRes] = await Promise.all([
      ctx.db
        .from("profiles")
        .select("id, employee_code, full_name, designation, department, avatar_file_id, employment_status")
        .eq("id", input.employeeId)
        .single(),
      ctx.db
        .from("employee_private")
        .select("blood_group, emergency_contact_phone")
        .eq("employee_id", input.employeeId)
        .maybeSingle(),
      CompanySettingsService.getSettings(ctx),
      ctx.db
        .from("employee_id_cards")
        .select("id, version_number, status")
        .eq("employee_id", input.employeeId)
        .order("version_number", { ascending: false })
        .limit(10)
    ]);

    const emp = unwrapSupabaseError<Record<string, unknown>>(empRes, "Employee not found");
    if (emp.employment_status === "exited" || emp.employment_status === "terminated") {
      throw new AppError("INVALID_STATE", "Cannot issue an active ID card to an exited or terminated employee.", 409);
    }

    let tplQuery = ctx.db.from("id_card_templates").select("*");
    if (input.templateId) {
      assertValidUuid(input.templateId, "ID card template");
      tplQuery = tplQuery.eq("id", input.templateId);
    } else {
      tplQuery = tplQuery.eq("is_default", true);
    }
    const tplRes = await tplQuery.limit(1).maybeSingle();
    const tpl = tplRes.data as Record<string, unknown> | null;
    if (!tpl) {
      throw new AppError("NOT_FOUND", "No active ID card template found.", 404);
    }

    const existing = existingRes.data ?? [];
    const maxVersion = existing.reduce((max, row) => Math.max(max, Number(row.version_number ?? 1)), 0);
    const activeIds = existing
      .filter((row) => ["active", "issued", "replacement_requested", "draft"].includes(String(row.status)))
      .map((row) => String(row.id));

    if (activeIds.length > 0) {
      await ctx.db.from("employee_id_cards").update({ status: "superseded" }).in("id", activeIds);
    }

    const now = new Date();
    const validityMonths = Number(tpl.validity_months ?? 24);
    const issuedMonth = monthYearLabel(now);
    const validThru = addMonthsLabel(now, validityMonths);
    const cardNumber = extractCardNumber(String(emp.employee_code));
    const qrToken = crypto.randomBytes(18).toString("base64url");
    const priv = (privRes.data ?? null) as Record<string, unknown> | null;
    const bloodGroup = input.bloodGroup ?? (priv?.blood_group ? String(priv.blood_group) : null);
    const emergencyPhone =
      input.emergencyPhone ?? (priv?.emergency_contact_phone ? String(priv.emergency_contact_phone) : null);
    const baseLocation = input.baseLocation?.trim() || "Hyderabad";

    if (input.bloodGroup && ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"].includes(input.bloodGroup)) {
      await ctx.db.from("employee_private").upsert(
        { employee_id: input.employeeId, blood_group: input.bloodGroup },
        { onConflict: "employee_id" }
      );
    }

    const renderData = this.buildRenderPayload({
      company: company as Record<string, unknown>,
      template: tpl,
      employee: emp,
      priv,
      cardNumber,
      issuedMonthLabel: issuedMonth,
      validThruLabel: validThru,
      qrToken,
      baseLocation,
      bloodGroupOverride: bloodGroup,
      emergencyPhoneOverride: emergencyPhone,
      appOrigin: input.appOrigin
    });

    const cardId = crypto.randomUUID();
    const pdfBytes = buildIdCardCr80Pdf(renderData);
    const stored = await storeGeneratedPrivatePdf({
      db: ctx.db,
      actorId: ctx.actor.userId,
      ownerId: input.employeeId,
      scope: "hr_confidential",
      entityType: "employee_id_card",
      entityId: cardId,
      subfolder: "id-cards",
      filename: `${String(emp.employee_code)}-v${maxVersion + 1}-CR80.pdf`,
      bytes: pdfBytes
    });

    const ins = await ctx.db
      .from("employee_id_cards")
      .insert({
        id: cardId,
        employee_id: input.employeeId,
        template_id: String(tpl.id),
        card_number: cardNumber,
        version_number: maxVersion + 1,
        status: "active",
        qr_verification_token: qrToken,
        issued_month_label: issuedMonth,
        valid_thru_label: validThru,
        blood_group: bloodGroup,
        emergency_phone_display: emergencyPhone,
        base_location: baseLocation,
        snapshot: {
          employee_code: emp.employee_code,
          full_name: emp.full_name,
          designation: emp.designation,
          department: emp.department,
          template_code: tpl.code
        },
        r2_pdf_key: stored.objectKey,
        pdf_file_id: stored.fileId,
        issued_by: ctx.actor.userId,
        issued_at: now.toISOString()
      })
      .select("*, employee:profiles!employee_id_cards_employee_id_fkey(id, employee_code, full_name, designation, department, avatar_file_id), template:id_card_templates!employee_id_cards_template_id_fkey(*)")
      .single();
    const created = unwrapSupabaseError<Record<string, unknown>>(ins, "Unable to issue employee ID card");

    await NotificationService.dispatch(ctx, {
      recipientId: input.employeeId,
      category: "system",
      eventType: "id_card_issued",
      title: `Digital ID Card Issued (v${maxVersion + 1})`,
      message: `Your official Esperance ID card (${String(emp.employee_code)}) is ready under My ID Card.`,
      entityType: "employee_id_card",
      entityId: cardId,
      actionPath: "/my-id-card"
    });

    await AuditService.record(ctx, {
      action: "hr.id_card_issued",
      entityType: "employee_id_card",
      entityId: cardId,
      afterData: {
        employee_id: input.employeeId,
        version_number: maxVersion + 1,
        card_number: cardNumber
      }
    });

    return {
      ...created,
      frontSvg: renderIdCardFrontSvg(renderData),
      backSvg: renderIdCardBackSvg(renderData)
    };
  }

  static async revokeCard(ctx: ServiceContext, cardId: string, reason: string) {
    requirePermission(ctx.actor, "id_card:revoke");
    assertValidUuid(cardId, "ID card");
    if (reason.trim().length < 3) {
      throw new AppError("VALIDATION_ERROR", "Revocation reason is required.", 400);
    }
    const upd = await ctx.db
      .from("employee_id_cards")
      .update({
        status: "revoked",
        revoked_at: new Date().toISOString(),
        revoked_by: ctx.actor.userId,
        revoke_reason: reason.trim()
      })
      .eq("id", cardId)
      .select("*")
      .single();
    const revoked = unwrapSupabaseError(upd, "Unable to revoke employee ID card");
    await AuditService.record(ctx, {
      action: "hr.id_card_revoked",
      entityType: "employee_id_card",
      entityId: cardId,
      afterData: { revoke_reason: reason.trim() }
    });
    return revoked;
  }

  static async requestReplacement(ctx: ServiceContext, cardId: string, reason: string) {
    assertActiveActor(ctx.actor);
    assertValidUuid(cardId, "ID card");
    const curRes = await ctx.db
      .from("employee_id_cards")
      .select("id, employee_id, status")
      .eq("id", cardId)
      .single();
    const cur = unwrapSupabaseError<Record<string, unknown>>(curRes, "ID card not found");

    const isOwner = String(cur.employee_id) === ctx.actor.userId;
    if (!isOwner && getPermissionScope(ctx.actor, "id_card:generate") !== "all") {
      throw new AppError("FORBIDDEN", "Not authorized to request replacement for this ID card.", 403);
    }
    if (!["active", "issued", "expired"].includes(String(cur.status))) {
      throw new AppError("INVALID_STATE", "Only an active or expired card can request replacement.", 409);
    }

    let writeDb = ctx.db;
    if (isSupabaseConfigured()) {
      try {
        writeDb = createServiceRoleSupabaseClient();
      } catch {
        writeDb = ctx.db;
      }
    }
    const upd = await writeDb
      .from("employee_id_cards")
      .update({
        status: "replacement_requested",
        replacement_requested_at: new Date().toISOString(),
        replacement_reason: reason.trim() || "Replacement requested by employee"
      })
      .eq("id", cardId)
      .select("*")
      .single();
    const updated = unwrapSupabaseError(upd, "Unable to request ID card replacement");

    await AuditService.record(ctx, {
      action: "hr.id_card_replacement_requested",
      entityType: "employee_id_card",
      entityId: cardId,
      afterData: { reason: reason.trim() }
    });
    return updated;
  }

  static async updateEmployeePhotoAndCardMeta(
    ctx: ServiceContext,
    employeeId: string,
    input: {
      avatarFileId?: string | null;
      bloodGroup?: string | null;
    }
  ) {
    assertActiveActor(ctx.actor);
    assertValidUuid(employeeId, "employee");
    const isSelf = employeeId === ctx.actor.userId;
    if (!isSelf && !canPerform(ctx.actor, "employee:manage_hr") && getPermissionScope(ctx.actor, "id_card:generate") !== "all") {
      throw new AppError("FORBIDDEN", "Not authorized to update this employee's photo or card details.", 403);
    }

    if (input.avatarFileId) {
      assertValidUuid(input.avatarFileId, "avatar file");
      const fileCheck = await ctx.db
        .from("files")
        .select("id, entity_type, owner_id, entity_id")
        .eq("id", input.avatarFileId)
        .maybeSingle();
      if (!fileCheck.data || fileCheck.data.entity_type !== "employee_avatar") {
        throw new AppError("INVALID_FILE", "Referenced photograph file was not found.", 404);
      }
      if (
        fileCheck.data.entity_id &&
        fileCheck.data.entity_id !== employeeId &&
        fileCheck.data.owner_id !== employeeId &&
        !canPerform(ctx.actor, "employee:manage_hr")
      ) {
        throw new AppError("FORBIDDEN", "Photograph file does not belong to this employee.", 403);
      }
      await ctx.db.from("profiles").update({ avatar_file_id: input.avatarFileId }).eq("id", employeeId);
    }

    if (input.bloodGroup !== undefined) {
      const bg = input.bloodGroup?.trim() || null;
      if (bg && !["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"].includes(bg)) {
        throw new AppError("VALIDATION_ERROR", "Invalid blood group value.", 400);
      }
      const adminDb = createServiceRoleSupabaseClient();
      await adminDb.from("employee_private").upsert(
        { employee_id: employeeId, blood_group: bg },
        { onConflict: "employee_id" }
      );
    }

    await AuditService.record(ctx, {
      action: "hr.employee_card_profile_updated",
      entityType: "profile",
      entityId: employeeId,
      afterData: { avatar_file_id: input.avatarFileId ?? undefined, blood_group: input.bloodGroup ?? undefined }
    });
    return { updated: true };
  }

  static async renderLivePreview(
    ctx: ServiceContext,
    input: {
      employeeId: string;
      templateOverrides?: Partial<Record<string, unknown>>;
      companyOverrides?: Partial<Record<string, unknown>>;
    }
  ) {
    const idCardScope = requirePermission(ctx.actor, "id_card:generate");
    assertValidUuid(input.employeeId, "employee");
    if (idCardScope !== "all" && input.employeeId !== ctx.actor.userId) {
      throw new AppError("FORBIDDEN", "Not authorized to preview another employee's ID card.", 403);
    }

    const [empRes, privRes, company, tplRes] = await Promise.all([
      ctx.db
        .from("profiles")
        .select("id, employee_code, full_name, designation, department, avatar_file_id")
        .eq("id", input.employeeId)
        .single(),
      ctx.db.from("employee_private").select("blood_group, emergency_contact_phone").eq("employee_id", input.employeeId).maybeSingle(),
      CompanySettingsService.getSettings(ctx),
      ctx.db.from("id_card_templates").select("*").eq("is_default", true).limit(1).maybeSingle()
    ]);

    const emp = unwrapSupabaseError<Record<string, unknown>>(empRes, "Employee not found");
    const mergedCompany = { ...(company as Record<string, unknown>), ...(input.companyOverrides ?? {}) };
    const mergedTpl = { ...((tplRes.data ?? {}) as Record<string, unknown>), ...(input.templateOverrides ?? {}) };
    const now = new Date();
    const renderData = this.buildRenderPayload({
      company: mergedCompany,
      template: mergedTpl,
      employee: emp,
      priv: (privRes.data ?? null) as Record<string, unknown> | null,
      cardNumber: extractCardNumber(String(emp.employee_code)),
      issuedMonthLabel: monthYearLabel(now),
      validThruLabel: addMonthsLabel(now, Number(mergedTpl.validity_months ?? 24)),
      qrToken: "PREVIEW-VERIFY"
    });
    return {
      frontSvg: renderIdCardFrontSvg(renderData),
      backSvg: renderIdCardBackSvg(renderData)
    };
  }

  static async verifyQrTokenPublic(token: string) {
    const clean = token.trim();
    if (!clean || clean.length < 8 || clean.length > 128) {
      return { valid: false, status: "unavailable", message: "Verification token is invalid or unavailable." };
    }
    const adminDb = createServiceRoleSupabaseClient();
    const [cardRes, companyRes] = await Promise.all([
      adminDb
        .from("employee_id_cards")
        .select(
          "id, card_number, status, issued_month_label, valid_thru_label, base_location, employee:profiles!employee_id_cards_employee_id_fkey(employee_code, full_name, designation, department, employment_status)"
        )
        .eq("qr_verification_token", clean)
        .maybeSingle(),
      adminDb
        .from("company_document_settings")
        .select("brand_name, company_legal_name, official_email, website")
        .eq("singleton_key", "default")
        .maybeSingle()
    ]);

    const company = (companyRes.data ?? {}) as Record<string, unknown>;
    const brandName = String(company.brand_name ?? "Esperance");
    const companyLegalName = String(company.company_legal_name ?? "Esperance Tech Pvt. Ltd.");

    const card = cardRes.data as Record<string, unknown> | null;
    if (!card) {
      return { valid: false, status: "unavailable", message: "No Esperance ID card matches this verification code.", brandName, companyLegalName };
    }

    const emp = (card.employee ?? {}) as Record<string, unknown>;
    const empStatus = String(emp.employment_status ?? "active");
    let effectiveStatus = String(card.status ?? "unavailable");
    if (effectiveStatus === "active" && isExpiredLabel(String(card.valid_thru_label ?? ""))) {
      effectiveStatus = "expired";
    }
    if ((empStatus === "exited" || empStatus === "terminated") && effectiveStatus === "active") {
      effectiveStatus = "revoked";
    }

    const isValid = effectiveStatus === "active" || effectiveStatus === "issued";
    if (!isValid) {
      return {
        valid: false,
        status: effectiveStatus,
        message:
          effectiveStatus === "revoked"
            ? "This ID card has been revoked and is no longer valid."
            : effectiveStatus === "superseded"
              ? "This card was superseded by a newer reissued card."
              : effectiveStatus === "expired"
                ? "This ID card validity period has expired."
                : `Card status: ${effectiveStatus.replaceAll("_", " ")}`,
        brandName,
        companyLegalName,
        officialEmail: String(company.official_email ?? "hello@theesperance.com"),
        website: String(company.website ?? "theesperance.com")
      };
    }

    return {
      valid: true,
      status: effectiveStatus,
      message: "Verified active Esperance employee credential.",
      brandName,
      companyLegalName,
      employeeName: String(emp.full_name ?? ""),
      employeeCode: String(emp.employee_code ?? ""),
      designation: String(emp.designation ?? ""),
      department: String(emp.department ?? ""),
      cardNumber: String(card.card_number ?? ""),
      baseLocation: String(card.base_location ?? "Hyderabad"),
      issuedMonthLabel: String(card.issued_month_label ?? ""),
      validThruLabel: String(card.valid_thru_label ?? ""),
      officialEmail: String(company.official_email ?? "hello@theesperance.com"),
      website: String(company.website ?? "theesperance.com")
    };
  }
}
