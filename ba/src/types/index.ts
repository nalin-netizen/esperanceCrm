export type AppRole =
  | "admin"
  | "ops_manager"
  | "manager"
  | "hr"
  | "sdr"
  | "bdm"
  | "sales";

export type EmploymentStatus =
  | "invited"
  | "active"
  | "on_notice"
  | "inactive"
  | "exited";

export type EmployeeAccountStatus =
  | "not_created"
  | "pending_activation"
  | "active"
  | "password_setup_required"
  | "suspended"
  | "disabled"
  | "revoked";

export type LeadStatus = "cold" | "warm" | "hot";
export type LeadTemperature = "hot" | "warm" | "cold" | "unclassified";
export type LeadWorkflowStatus =
  | "new"
  | "assigned"
  | "contacted"
  | "interested"
  | "follow_up_required"
  | "qualified"
  | "unreachable"
  | "nurturing"
  | "not_interested"
  | "disqualified"
  | "converted"
  | "archived";
export type LeadPriority = "none" | "low" | "medium" | "high" | "urgent" | "critical";
export type EntityPriority = "none" | "low" | "medium" | "high" | "critical";
export type ClientStatus = "prospect" | "active" | "inactive" | "lost";
export type TransferStatus =
  | "pending_approval"
  | "pending_acceptance"
  | "accepted"
  | "rejected"
  | "cancelled";

export type ImportMode = "lead_import" | "activity_import";
export type ImportStatus = "uploaded" | "previewed" | "processing" | "completed" | "failed";

export type ActivityType =
  | "call"
  | "email"
  | "whatsapp"
  | "meeting_scheduled"
  | "meeting_held"
  | "follow_up";

export type CallOutcome =
  | "connected"
  | "no_answer"
  | "callback"
  | "interested"
  | "not_interested";

export type MeetingStatus =
  | "scheduled"
  | "rescheduled"
  | "completed"
  | "cancelled"
  | "no_show";

export type DealStage =
  | "meeting_completed"
  | "proposal_sent"
  | "negotiation"
  | "won"
  | "lost";

export type ProposalStatus = "draft" | "sent" | "accepted" | "rejected";
export type OnboardingStatus = "not_started" | "in_progress" | "awaiting_handover" | "completed";
export type DailyUpdateStatus = "not_submitted" | "submitted_on_time" | "submitted_late" | "reviewed";
export type RagStatus = "red" | "yellow" | "green";
export type KpiPeriod = "daily" | "weekly" | "monthly";
export type CandidateStage = "applied" | "screening" | "interview" | "offer" | "joined" | "rejected";
export type JobOpeningStatus = "draft" | "open" | "on_hold" | "closed";
export type HrDocumentType =
  | "aadhaar"
  | "pan"
  | "offer_letter"
  | "employment_contract"
  | "relieving_letter"
  | "other";
export type DocumentVerificationStatus = "pending" | "verified" | "rejected" | "expired";
export type StorageBucketScope = "private" | "hr_confidential";

export type AttendanceStatus =
  | "present"
  | "late_check_in"
  | "early_check_out"
  | "absent"
  | "half_day"
  | "on_leave"
  | "holiday"
  | "weekly_off"
  | "pending_review";

export type PresenceStatus = "online" | "away" | "offline";

export type WorkLocationStatus =
  | "in_office"
  | "work_from_home"
  | "out_of_office"
  | "client_location"
  | "on_leave"
  | "not_confirmed";

export type AvailabilityStatus =
  | "available"
  | "busy"
  | "in_meeting"
  | "on_break"
  | "do_not_disturb"
  | "checked_out"
  | "unavailable";

export type WorkArrangementType = "work_from_home" | "out_of_office" | "client_location" | "onsite_visit";
export type RequestApprovalStatus = "pending" | "approved" | "rejected" | "cancelled";
export type LeaveType = "casual" | "sick" | "earned" | "unpaid" | "optional_holiday" | "compensatory";
export type BreakType = "short_break" | "lunch" | "personal" | "meeting_break";
export type LogoutType = "explicit_logout" | "timeout" | "admin_revoked";

export interface EmployeeStatusSnapshot {
  userId: string;
  presenceStatus: PresenceStatus;
  workLocation: WorkLocationStatus;
  availabilityStatus: AvailabilityStatus;
  isCheckedIn: boolean;
  onBreak: boolean;
  manualStatusNote?: string | null;
  lastSeenAt?: string | null;
  lastHeartbeatAt?: string | null;
}

export type AccessScope = "all" | "team" | "own" | "limited" | "none";
export type PermissionOverrideMode = "inherit" | "allow" | "deny";

export interface RolePermissionRecord {
  id: string;
  role: AppRole;
  action: string;
  scope: AccessScope;
  reason: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface EmployeePermissionOverrideRecord {
  id: string;
  user_id: string;
  action: string;
  mode: PermissionOverrideMode;
  scope: AccessScope | null;
  is_temporary: boolean;
  effective_from: string;
  expires_at: string | null;
  reason: string;
  granted_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ActorContext {
  userId: string;
  /** Employee reference code (ESP-E-0001), used for readable profile URLs. */
  employeeCode?: string | null;
  email: string;
  fullName: string;
  role: AppRole;
  teamId: string | null;
  reportingManagerId: string | null;
  employmentStatus: EmploymentStatus;
  accountStatus?: EmployeeAccountStatus;
  mustChangePassword: boolean;
  permissionRevision?: number;
  effectivePermissions?: Record<string, AccessScope>;
  /** Dynamic custom role replacing the template role's application permissions. */
  customRole?: { id: string; name: string } | null;
  /** Feature keys switched off for this actor by Admin Feature Control (modules, page groups, system features). */
  unavailableFeatures?: string[];
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface ProfileRecord {
  id: string;
  employee_code: string;
  full_name: string;
  email: string;
  phone: string | null;
  designation: string | null;
  department?: string | null;
  department_id?: string | null;
  role: AppRole;
  team_id: string | null;
  reporting_manager_id: string | null;
  employment_status: EmploymentStatus;
  account_status?: EmployeeAccountStatus;
  joining_date: string | null;
  exit_date: string | null;
  avatar_file_key: string | null;
  avatar_file_id?: string | null;
  archived_at?: string | null;
  archived_by?: string | null;
  archive_reason?: string | null;
  must_change_password?: boolean;
  password_changed_at?: string | null;
  permission_revision?: number;
  created_at: string;
  updated_at: string;
}

export interface LeadRecord {
  id: string;
  lead_code: string;
  company_name: string;
  contact_name: string;
  designation: string | null;
  phone: string | null;
  alternate_phone?: string | null;
  normalized_phone: string | null;
  email: string | null;
  normalized_email: string | null;
  website: string | null;
  industry: string | null;
  city: string | null;
  country: string | null;
  lead_source: string;
  status: LeadStatus;
  temperature?: LeadTemperature;
  workflow_status?: LeadWorkflowStatus;
  priority?: LeadPriority;
  interested: boolean;
  original_generator_id: string;
  current_handler_id: string;
  team_id: string | null;
  last_contacted_at: string | null;
  next_follow_up_at: string | null;
  notes: string | null;
  upload_batch_id: string | null;
  duplicate_fingerprint: string | null;
  archived_at?: string | null;
  archived_by?: string | null;
  created_at: string;
  updated_at: string;
  tags?: TagRecord[];
  /** Interested services (migration 0038), primary first. */
  requirements_status?: string | null;
  services?: Array<{ serviceId?: string | null; name: string; isPrimary: boolean; isOther: boolean }>;
  service_requirements_status?: "not_confirmed" | "partially_confirmed" | "confirmed";
}

export interface TagRecord {
  id: string;
  name: string;
  slug: string;
  color: string;
  category?: "general" | "service" | "source" | "custom";
  description?: string | null;
  is_active: boolean;
  archived_at?: string | null;
  archived_by?: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ClientContactRecord {
  id: string;
  client_id: string;
  full_name: string;
  designation: string | null;
  email: string | null;
  phone: string | null;
  is_primary: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ClientRecord {
  id: string;
  client_code: string;
  lead_id: string;
  original_generator_id: string;
  current_handler_id: string;
  team_id: string | null;
  company_name: string;
  primary_contact_name: string;
  primary_contact_phone: string | null;
  primary_contact_email: string | null;
  website: string | null;
  industry: string | null;
  city: string | null;
  country: string | null;
  gstin: string | null;
  billing_address: string | null;
  notes?: string | null;
  priority?: EntityPriority;
  status: ClientStatus;
  onboarding_status: OnboardingStatus;
  onboarded_by: string | null;
  onboarded_at: string | null;
  delivery_contact_id: string | null;
  delivery_acknowledged_by: string | null;
  delivery_acknowledged_at: string | null;
  delivery_notes: string | null;
  archived_at?: string | null;
  archived_by?: string | null;
  created_at: string;
  updated_at: string;
  tags?: TagRecord[];
}

export interface TransferRecord {
  id: string;
  lead_id: string;
  client_id: string | null;
  from_handler_id: string;
  to_handler_id: string;
  to_team_id: string | null;
  initiated_by: string;
  approved_by: string | null;
  accepted_by: string | null;
  rejected_by: string | null;
  cancelled_by: string | null;
  status: TransferStatus;
  requires_approval: boolean;
  is_admin_override: boolean;
  override_reason: string | null;
  reason: string;
  requirement_summary: string | null;
  pending_tasks: string | null;
  follow_up_at: string | null;
  handover_notes: string | null;
  rejection_reason: string | null;
  requested_at: string;
  approved_at: string | null;
  accepted_at: string | null;
  rejected_at: string | null;
  cancelled_at: string | null;
}

export type DealStageAggregate = {
  stage: string;
  count: number;
  totalValuePaise: number;
};

export interface SalesWorkStats {
  totalLeadsUploaded: number;
  validLeads: number;
  duplicateLeads: number;
  failedRecords: number;
  newLeadsCreated: number;
  hotLeads: number;
  interestedClients: number;
  callsCompleted: number;
  connectedCalls: number;
  unansweredCalls: number;
  followUpsScheduled: number;
  meetingsScheduled: number;
  meetingsAttended: number;
  proposalsSent: number;
  dealsWon: number;
  wonDealValuePaise: number;
  uploadSuccessRate: number;
  callConnectionRate: number;
  leadQualificationRate: number;
  meetingConversionRate: number;
  dealConversionRate: number;
  /** Reused by dashboard cards/charts to avoid calling aggregateDealsByStage twice. */
  dealStages?: DealStageAggregate[];
}

export interface HrDashboardSummary {
  totalEmployees: number;
  activeEmployees: number;
  onNoticeEmployees: number;
  exitedEmployees: number;
  openJobOpenings: number;
  candidatesByStage: Record<CandidateStage, number>;
}
