"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Briefcase,
  CheckCircle2,
  Copy,
  Edit3,
  History,
  Layers,
  ListChecks,
  Plus,
  Power,
  RotateCcw,
  Tag,
  Trash2
} from "lucide-react";
import type {
  CatalogCategory,
  CatalogService,
  ServiceBillingModel,
  ServiceWorkflowTemplate
} from "@esperance/ba";
import {
  SERVICE_BILLING_LABELS,
  SERVICE_BILLING_MODELS,
  WORK_TYPES,
  formatInrFromPaise
} from "@esperance/ba/shared-core";
import {
  addServicePricingAction,
  deleteServiceAction,
  duplicateServiceAction,
  getServicePricingHistoryAction,
  reorderCategoriesAction,
  reorderServicesAction,
  saveServiceAction,
  saveServiceCategoryAction,
  setServiceCategoryStateAction,
  setServiceStateAction,
  setServiceWorkflowTemplatesAction
} from "@/features/services/actions";
import { KPICard } from "@/components/shared/kpi-card";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Drawer,
  EmptyState,
  FormField,
  Input,
  SelectNative,
  Textarea,
  tabButtonClass
} from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";

type HistoryRow = {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  reason: string | null;
  actorName: string | null;
  createdAt: string;
};

type OptionItem = { id: string; name: string };
type EmployeeOption = { id: string; fullName: string; role: string; employeeCode: string | null };

interface DeliverableDraft {
  name: string;
  description: string;
  defaultQuantity: string;
  unit: string;
}

interface WorkflowTemplateDraft {
  taskTitle: string;
  description: string;
  workType: string;
  acceptanceCriteria: string;
  estimatedMinutes: string;
  defaultRoleHint: string;
  relativeDueDays: string;
  reviewRequired: boolean;
  isActive: boolean;
}

export function AdminServicesView({
  initialCategories,
  initialUncategorised,
  initialHistory,
  departments,
  teams,
  employees
}: {
  initialCategories: CatalogCategory[];
  initialUncategorised: CatalogService[];
  initialHistory: HistoryRow[];
  departments: OptionItem[];
  teams: OptionItem[];
  employees: EmployeeOption[];
}) {
  const router = useRouter();
  const [tab, setTab] = React.useState<"catalogue" | "workflows" | "history">("catalogue");
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<"all" | "active" | "inactive" | "archived">("all");
  const [busyId, setBusyId] = React.useState<string | null>(null);

  // Category drawer state
  const [catOpen, setCatOpen] = React.useState(false);
  const [catForm, setCatForm] = React.useState({ id: "", name: "", description: "" });

  // Service drawer state
  const [svcOpen, setSvcOpen] = React.useState(false);
  const [svcForm, setSvcForm] = React.useState({
    id: "",
    name: "",
    categoryId: "",
    parentServiceId: "",
    description: "",
    details: "",
    serviceType: "",
    billingModel: "" as "" | ServiceBillingModel,
    estimatedDurationDays: "",
    departmentId: "",
    teamId: "",
    defaultManagerId: ""
  });
  const [deliverables, setDeliverables] = React.useState<DeliverableDraft[]>([]);

  // Pricing drawer state
  const [priceService, setPriceService] = React.useState<CatalogService | null>(null);
  const [priceForm, setPriceForm] = React.useState({
    billingModel: "one_time" as ServiceBillingModel,
    basePriceInr: "",
    minimumValueInr: "",
    currency: "INR",
    taxNote: "",
    effectiveFrom: new Date().toISOString().slice(0, 10),
    reason: ""
  });
  const [priceHistory, setPriceHistory] = React.useState<Array<Record<string, unknown>>>([]);
  const [loadingPriceHist, setLoadingPriceHist] = React.useState(false);

  // Workflow templates drawer/tab state
  const [wfService, setWfService] = React.useState<CatalogService | null>(null);
  const [wfDrafts, setWfDrafts] = React.useState<WorkflowTemplateDraft[]>([]);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = React.useState<CatalogService | null>(null);

  const allServices = React.useMemo(
    () => [...initialCategories.flatMap((c) => c.services), ...initialUncategorised],
    [initialCategories, initialUncategorised]
  );

  const totalServices = allServices.length;
  const activeServices = allServices.filter((s) => s.isActive && !s.archivedAt).length;
  const inactiveServices = allServices.filter((s) => !s.isActive && !s.archivedAt).length;
  const archivedServices = allServices.filter((s) => Boolean(s.archivedAt)).length;

  const q = search.trim().toLowerCase();
  const matchesFilter = (s: CatalogService) => {
    if (statusFilter === "active" && (!s.isActive || s.archivedAt)) return false;
    if (statusFilter === "inactive" && (s.isActive || s.archivedAt)) return false;
    if (statusFilter === "archived" && !s.archivedAt) return false;
    if (statusFilter === "all" && s.archivedAt) return false;
    if (!q) return true;
    return (
      s.name.toLowerCase().includes(q) ||
      s.code.toLowerCase().includes(q) ||
      (s.description ?? "").toLowerCase().includes(q) ||
      (s.departmentName ?? "").toLowerCase().includes(q)
    );
  };

  function openNewCategory() {
    setCatForm({ id: "", name: "", description: "" });
    setCatOpen(true);
  }

  function openEditCategory(cat: CatalogCategory) {
    setCatForm({ id: cat.id, name: cat.name, description: cat.description ?? "" });
    setCatOpen(true);
  }

  async function saveCategory(e: React.FormEvent) {
    e.preventDefault();
    setBusyId("cat");
    try {
      await callAction(
        saveServiceCategoryAction({
          ...(catForm.id ? { id: catForm.id } : {}),
          name: catForm.name,
          description: catForm.description || null
        })
      );
      toast.success(catForm.id ? "Category updated." : "Category created.");
      setCatOpen(false);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save category.");
    } finally {
      setBusyId(null);
    }
  }

  function openNewService(defaultCategoryId = "") {
    setSvcForm({
      id: "",
      name: "",
      categoryId: defaultCategoryId,
      parentServiceId: "",
      description: "",
      details: "",
      serviceType: "",
      billingModel: "",
      estimatedDurationDays: "",
      departmentId: "",
      teamId: "",
      defaultManagerId: ""
    });
    setDeliverables([]);
    setSvcOpen(true);
  }

  function openEditService(s: CatalogService) {
    setSvcForm({
      id: s.id,
      name: s.name,
      categoryId: s.categoryId ?? "",
      parentServiceId: s.parentServiceId ?? "",
      description: s.description ?? "",
      details: s.details ?? "",
      serviceType: s.serviceType ?? "",
      billingModel: s.billingModel ?? "",
      estimatedDurationDays: s.estimatedDurationDays != null ? String(s.estimatedDurationDays) : "",
      departmentId: s.departmentId ?? "",
      teamId: s.teamId ?? "",
      defaultManagerId: s.defaultManagerId ?? ""
    });
    setDeliverables(
      s.deliverables.map((d) => ({
        name: d.name,
        description: d.description ?? "",
        defaultQuantity: d.defaultQuantity != null ? String(d.defaultQuantity) : "",
        unit: d.unit ?? ""
      }))
    );
    setSvcOpen(true);
  }

  async function saveService(e: React.FormEvent) {
    e.preventDefault();
    setBusyId("svc");
    try {
      const payload = {
        ...(svcForm.id ? { id: svcForm.id } : {}),
        name: svcForm.name,
        categoryId: svcForm.categoryId || null,
        parentServiceId: svcForm.parentServiceId || null,
        description: svcForm.description || null,
        details: svcForm.details || null,
        serviceType: svcForm.serviceType || null,
        billingModel: svcForm.billingModel || null,
        estimatedDurationDays: svcForm.estimatedDurationDays ? Number(svcForm.estimatedDurationDays) : null,
        departmentId: svcForm.departmentId || null,
        teamId: svcForm.teamId || null,
        defaultManagerId: svcForm.defaultManagerId || null
      };
      const cleanDeliverables = deliverables
        .filter((d) => d.name.trim().length >= 2)
        .map((d) => ({
          name: d.name.trim(),
          description: d.description.trim() || null,
          defaultQuantity: d.defaultQuantity ? Number(d.defaultQuantity) : null,
          unit: d.unit.trim() || null
        }));
      await callAction(saveServiceAction(payload, cleanDeliverables));
      toast.success(svcForm.id ? "Service updated." : "Service created (inactive draft). Enable it to show in Leads & Deals.");
      setSvcOpen(false);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save service.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleServiceState(s: CatalogService, state: "enable" | "disable" | "archive" | "restore") {
    setBusyId(s.id);
    try {
      await callAction(setServiceStateAction(s.id, state));
      toast.success(`Service "${s.name}" ${state}d.`);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Unable to ${state} service.`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleCategoryState(c: CatalogCategory, state: "enable" | "disable" | "archive" | "restore") {
    setBusyId(c.id);
    try {
      await callAction(setServiceCategoryStateAction(c.id, state));
      toast.success(`Category "${c.name}" ${state}d.`);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Unable to ${state} category.`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDuplicate(s: CatalogService) {
    setBusyId(s.id);
    try {
      await callAction(duplicateServiceAction(s.id));
      toast.success(`Duplicated "${s.name}" as a new inactive draft.`);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to duplicate service.");
    } finally {
      setBusyId(null);
    }
  }

  async function confirmDeleteService() {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    try {
      await callAction(deleteServiceAction(deleteTarget.id));
      toast.success(`Deleted unused service "${deleteTarget.name}".`);
      setDeleteTarget(null);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to delete service.");
    } finally {
      setBusyId(null);
    }
  }

  async function moveCategory(idx: number, dir: -1 | 1) {
    const target = idx + dir;
    if (target < 0 || target >= initialCategories.length) return;
    const ids = initialCategories.map((c) => c.id);
    const [moved] = ids.splice(idx, 1);
    ids.splice(target, 0, moved!);
    try {
      await callAction(reorderCategoriesAction(ids));
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to reorder categories.");
    }
  }

  async function moveService(catServices: CatalogService[], idx: number, dir: -1 | 1) {
    const target = idx + dir;
    if (target < 0 || target >= catServices.length) return;
    const ids = catServices.map((s) => s.id);
    const [moved] = ids.splice(idx, 1);
    ids.splice(target, 0, moved!);
    try {
      await callAction(reorderServicesAction(ids));
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to reorder services.");
    }
  }

  async function openPricingDrawer(s: CatalogService) {
    setPriceService(s);
    setPriceForm({
      billingModel: s.currentPrice?.billingModel ?? s.billingModel ?? "one_time",
      basePriceInr: s.currentPrice?.basePricePaise != null ? String(Math.round(s.currentPrice.basePricePaise / 100)) : "",
      minimumValueInr:
        s.currentPrice?.minimumValuePaise != null ? String(Math.round(s.currentPrice.minimumValuePaise / 100)) : "",
      currency: s.currentPrice?.currency ?? "INR",
      taxNote: s.currentPrice?.taxNote ?? "",
      effectiveFrom: new Date().toISOString().slice(0, 10),
      reason: ""
    });
    setLoadingPriceHist(true);
    try {
      const hist = await callAction(getServicePricingHistoryAction(s.id));
      setPriceHistory(hist);
    } catch {
      setPriceHistory([]);
    } finally {
      setLoadingPriceHist(false);
    }
  }

  async function savePricing(e: React.FormEvent) {
    e.preventDefault();
    if (!priceService) return;
    setBusyId("price");
    try {
      const basePaise = priceForm.basePriceInr.trim() ? Math.round(Number(priceForm.basePriceInr) * 100) : null;
      const minPaise = priceForm.minimumValueInr.trim() ? Math.round(Number(priceForm.minimumValueInr) * 100) : null;
      await callAction(
        addServicePricingAction(priceService.id, {
          billingModel: priceForm.billingModel,
          basePricePaise: basePaise,
          minimumValuePaise: minPaise,
          currency: priceForm.currency || "INR",
          taxNote: priceForm.taxNote || null,
          effectiveFrom: priceForm.effectiveFrom,
          reason: priceForm.reason
        })
      );
      toast.success("New pricing version recorded.");
      setPriceService(null);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save price version.");
    } finally {
      setBusyId(null);
    }
  }

  function openWorkflowDrawer(s: CatalogService) {
    setWfService(s);
    const list: ServiceWorkflowTemplate[] = s.workflowTemplates ?? [];
    setWfDrafts(
      list.length
        ? list.map((t) => ({
            taskTitle: t.taskTitle,
            description: t.description ?? "",
            workType: t.workType,
            acceptanceCriteria: t.acceptanceCriteria ?? "",
            estimatedMinutes: t.estimatedMinutes != null ? String(t.estimatedMinutes) : "",
            defaultRoleHint: t.defaultRoleHint ?? "",
            relativeDueDays: String(t.relativeDueDays),
            reviewRequired: t.reviewRequired,
            isActive: t.isActive
          }))
        : [
            {
              taskTitle: "",
              description: "",
              workType: "operations",
              acceptanceCriteria: "",
              estimatedMinutes: "",
              defaultRoleHint: "",
              relativeDueDays: "7",
              reviewRequired: true,
              isActive: true
            }
          ]
    );
  }

  async function saveWorkflowTemplates(e: React.FormEvent) {
    e.preventDefault();
    if (!wfService) return;
    setBusyId("wf");
    try {
      const cleaned = wfDrafts
        .filter((d) => d.taskTitle.trim().length >= 2)
        .map((d) => ({
          taskTitle: d.taskTitle.trim(),
          description: d.description.trim() || null,
          workType: d.workType || "general",
          acceptanceCriteria: d.acceptanceCriteria.trim() || null,
          estimatedMinutes: d.estimatedMinutes ? Number(d.estimatedMinutes) : null,
          defaultRoleHint: d.defaultRoleHint.trim() || null,
          relativeDueDays: Number(d.relativeDueDays || 7),
          reviewRequired: d.reviewRequired,
          isActive: d.isActive
        }));
      await callAction(setServiceWorkflowTemplatesAction(wfService.id, cleaned));
      toast.success(`Saved ${cleaned.length} workflow task template(s) for ${wfService.name}.`);
      setWfService(null);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save workflow templates.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* KPI strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KPICard label="Total Services" value={String(totalServices)} sublabel={`${initialCategories.length} categories configured`} />
        <KPICard label="Active Services" value={String(activeServices)} sublabel="Selectable across Leads & Deals" />
        <KPICard label="Draft / Inactive" value={String(inactiveServices)} sublabel="Hidden until enabled by Admin" />
        <KPICard label="Archived" value={String(archivedServices)} sublabel="Historical links preserved" />
      </div>

      {/* Controls & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-[8px] border border-border bg-card p-1">
          <button type="button" className={tabButtonClass(tab === "catalogue")} onClick={() => setTab("catalogue")}>
            <Layers className="size-4" />
            Service Catalogue
          </button>
          <button type="button" className={tabButtonClass(tab === "workflows")} onClick={() => setTab("workflows")}>
            <ListChecks className="size-4" />
            Workflow Blueprints
          </button>
          <button type="button" className={tabButtonClass(tab === "history")} onClick={() => setTab("history")}>
            <History className="size-4" />
            Change History
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/reports?tab=services"
            className="inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-border bg-card px-3 text-[13px] font-medium text-foreground hover:bg-[var(--hover-bg)]"
          >
            <Briefcase className="size-4" />
            Service Business Report
          </Link>
          <Button variant="outline" size="sm" onClick={openNewCategory}>
            <Tag className="size-4" /> New Category
          </Button>
          <Button size="sm" onClick={() => openNewService(initialCategories[0]?.id ?? "")}>
            <Plus className="size-4" /> Add Service
          </Button>
        </div>
      </div>

      {tab === "catalogue" ? (
        <div className="space-y-4">
          {/* Search & Status Filter */}
          <Card>
            <CardContent className="flex flex-wrap items-center gap-3 pt-4">
              <div className="min-w-[220px] flex-1">
                <Input
                  placeholder="Search services by code (SRV-0001), name, or department..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <SelectNative
                className="w-44"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
                aria-label="Filter by status"
              >
                <option value="all">Active & Drafts</option>
                <option value="active">Active Only</option>
                <option value="inactive">Drafts / Inactive</option>
                <option value="archived">Archived Only</option>
              </SelectNative>
            </CardContent>
          </Card>

          {initialCategories.length === 0 && initialUncategorised.length === 0 ? (
            <EmptyState
              title="No services configured"
              description="Create your first category and service to enable service selection across CRM and Operations."
              action={<Button onClick={openNewCategory}>Create Category</Button>}
            />
          ) : null}

          {initialCategories.map((cat, catIdx) => {
            const visibleServices = cat.services.filter(matchesFilter);
            if (statusFilter !== "all" && visibleServices.length === 0 && !q) return null;
            return (
              <Card key={cat.id}>
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-border py-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <CardTitle className="text-base">{cat.name}</CardTitle>
                      {cat.archivedAt ? (
                        <Badge tone="neutral">Archived</Badge>
                      ) : cat.isActive ? (
                        <Badge tone="success">Active</Badge>
                      ) : (
                        <Badge tone="warning">Inactive</Badge>
                      )}
                      <span className="text-xs text-muted-foreground">{cat.services.length} services</span>
                    </div>
                    {cat.description ? <p className="mt-0.5 text-xs text-muted-foreground">{cat.description}</p> : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => moveCategory(catIdx, -1)}
                      disabled={catIdx === 0}
                      title="Move category up"
                    >
                      <ArrowUp />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => moveCategory(catIdx, 1)}
                      disabled={catIdx === initialCategories.length - 1}
                      title="Move category down"
                    >
                      <ArrowDown />
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => openEditCategory(cat)}>
                      <Edit3 /> Edit
                    </Button>
                    {!cat.archivedAt ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busyId === cat.id}
                        onClick={() => handleCategoryState(cat, cat.isActive ? "disable" : "enable")}
                      >
                        <Power /> {cat.isActive ? "Disable" : "Enable"}
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busyId === cat.id}
                        onClick={() => handleCategoryState(cat, "restore")}
                      >
                        <RotateCcw /> Restore
                      </Button>
                    )}
                    <Button variant="secondary" size="sm" onClick={() => openNewService(cat.id)}>
                      <Plus /> Add Here
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  {visibleServices.length === 0 ? (
                    <p className="px-4 py-4 text-xs text-muted-foreground">No services match the current filter in this category.</p>
                  ) : (
                    <div className="divide-y divide-border">
                      {visibleServices.map((s, sIdx) => {
                        const totalRefs =
                          (s.usage?.leads ?? 0) +
                          (s.usage?.clientServices ?? 0) +
                          (s.usage?.deals ?? 0) +
                          (s.usage?.proposals ?? 0) +
                          (s.usage?.projects ?? 0);
                        return (
                          <div
                            key={s.id}
                            className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                                  {s.code}
                                </span>
                                <span className="font-medium text-foreground">{s.name}</span>
                                {s.archivedAt ? (
                                  <Badge tone="neutral">Archived</Badge>
                                ) : s.isActive ? (
                                  <Badge tone="success">Active</Badge>
                                ) : (
                                  <Badge tone="warning">Draft / Disabled</Badge>
                                )}
                                {s.departmentName ? <Badge tone="info">{s.departmentName}</Badge> : null}
                                {s.billingModel ? (
                                  <Badge tone="neutral">{SERVICE_BILLING_LABELS[s.billingModel]}</Badge>
                                ) : null}
                              </div>
                              {s.description ? (
                                <p className="text-xs text-muted-foreground">{s.description}</p>
                              ) : null}
                              <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                                <span>Deliverables: {s.deliverables.length}</span>
                                <span>Workflow tasks: {s.workflowTemplates?.length ?? 0}</span>
                                {s.estimatedDurationDays ? <span>Est. {s.estimatedDurationDays} days</span> : null}
                                {s.currentPrice ? (
                                  <span className="font-medium text-foreground">
                                    Base guidance:{" "}
                                    {s.currentPrice.basePricePaise != null
                                      ? formatInrFromPaise(s.currentPrice.basePricePaise)
                                      : "Custom"}
                                    {` (v${s.currentPrice.version})`}
                                  </span>
                                ) : null}
                                <span>
                                  Usage: {s.usage?.leads ?? 0} leads · {s.usage?.deals ?? 0} deals ·{" "}
                                  {s.usage?.projects ?? 0} projects
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                onClick={() => moveService(cat.services, sIdx, -1)}
                                disabled={sIdx === 0}
                                title="Move up"
                              >
                                <ArrowUp />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                onClick={() => moveService(cat.services, sIdx, 1)}
                                disabled={sIdx === cat.services.length - 1}
                                title="Move down"
                              >
                                <ArrowDown />
                              </Button>
                              <Button variant="outline" size="sm" onClick={() => openEditService(s)}>
                                <Edit3 /> Edit
                              </Button>
                              <Button variant="outline" size="sm" onClick={() => openPricingDrawer(s)}>
                                Pricing
                              </Button>
                              <Button variant="outline" size="sm" onClick={() => openWorkflowDrawer(s)}>
                                <ListChecks /> Tasks ({s.workflowTemplates?.length ?? 0})
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busyId === s.id}
                                onClick={() => handleDuplicate(s)}
                                title="Duplicate service"
                              >
                                <Copy />
                              </Button>
                              {!s.archivedAt ? (
                                <>
                                  <Button
                                    variant={s.isActive ? "outline" : "primary"}
                                    size="sm"
                                    disabled={busyId === s.id}
                                    onClick={() => handleServiceState(s, s.isActive ? "disable" : "enable")}
                                  >
                                    <CheckCircle2 /> {s.isActive ? "Disable" : "Enable"}
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    disabled={busyId === s.id}
                                    onClick={() => handleServiceState(s, "archive")}
                                    title="Archive service"
                                  >
                                    <Archive />
                                  </Button>
                                </>
                              ) : (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={busyId === s.id}
                                  onClick={() => handleServiceState(s, "restore")}
                                >
                                  <RotateCcw /> Restore
                                </Button>
                              )}
                              {totalRefs === 0 ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={busyId === s.id}
                                  onClick={() => setDeleteTarget(s)}
                                  title="Delete unused service"
                                >
                                  <Trash2 className="text-[var(--danger)]" />
                                </Button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}

          {initialUncategorised.filter(matchesFilter).length > 0 ? (
            <Card>
              <CardHeader className="border-b border-border py-3">
                <CardTitle className="text-base">Uncategorised Services</CardTitle>
              </CardHeader>
              <CardContent className="divide-y divide-border p-0">
                {initialUncategorised.filter(matchesFilter).map((s) => (
                  <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <div>
                      <span className="mr-2 font-mono text-xs text-muted-foreground">{s.code}</span>
                      <span className="font-medium">{s.name}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button variant="outline" size="sm" onClick={() => openEditService(s)}>
                        Edit
                      </Button>
                      <Button
                        variant={s.isActive ? "outline" : "primary"}
                        size="sm"
                        onClick={() => handleServiceState(s, s.isActive ? "disable" : "enable")}
                      >
                        {s.isActive ? "Disable" : "Enable"}
                      </Button>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : null}

      {tab === "workflows" ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Service Workflow Task Templates</CardTitle>
            <p className="text-xs text-muted-foreground">
              Configure repeatable task blueprints per service. When a won deal becomes a Project, managers can allocate all service tasks in one click.
            </p>
          </CardHeader>
          <CardContent className="divide-y divide-border p-0">
            {allServices
              .filter((s) => !s.archivedAt)
              .map((s) => (
                <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-muted-foreground">{s.code}</span>
                      <span className="font-medium">{s.name}</span>
                      <Badge tone={s.isActive ? "success" : "warning"}>{s.isActive ? "Active" : "Draft"}</Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {s.workflowTemplates?.length
                        ? s.workflowTemplates.map((w) => `${w.taskTitle} (+${w.relativeDueDays}d)`).join(" · ")
                        : "No workflow tasks configured yet."}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => openWorkflowDrawer(s)}>
                    Configure Tasks ({s.workflowTemplates?.length ?? 0})
                  </Button>
                </div>
              ))}
          </CardContent>
        </Card>
      ) : null}

      {tab === "history" ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Service Configuration Audit History</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">When</th>
                  <th className="px-4 py-2 font-medium">Action</th>
                  <th className="px-4 py-2 font-medium">Actor</th>
                  <th className="px-4 py-2 font-medium">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {initialHistory.map((h) => (
                  <tr key={h.id}>
                    <td className="px-4 py-2 text-xs text-muted-foreground">
                      {new Date(h.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}
                    </td>
                    <td className="px-4 py-2 font-medium">{h.action}</td>
                    <td className="px-4 py-2 text-xs">{h.actorName ?? "System"}</td>
                    <td className="px-4 py-2 text-xs text-muted-foreground">{h.reason ?? "—"}</td>
                  </tr>
                ))}
                {initialHistory.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-xs text-muted-foreground">
                      No service catalogue changes recorded yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : null}

      {/* Category Drawer */}
      <Drawer
        open={catOpen}
        onClose={() => setCatOpen(false)}
        title={catForm.id ? "Edit Service Category" : "New Service Category"}
      >
        <form className="space-y-4" onSubmit={saveCategory}>
          <FormField label="Category Name" required>
            <Input
              value={catForm.name}
              onChange={(e) => setCatForm((p) => ({ ...p, name: e.target.value }))}
              placeholder="e.g. Web & Digital Platforms"
              required
            />
          </FormField>
          <FormField label="Description">
            <Textarea
              rows={3}
              value={catForm.description}
              onChange={(e) => setCatForm((p) => ({ ...p, description: e.target.value }))}
            />
          </FormField>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCatOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === "cat"}>
              {catForm.id ? "Save Changes" : "Create Category"}
            </Button>
          </div>
        </form>
      </Drawer>

      {/* Service + Deliverables Drawer */}
      <Drawer
        open={svcOpen}
        onClose={() => setSvcOpen(false)}
        title={svcForm.id ? "Edit Service" : "Add Catalogue Service"}
        description="New services start as inactive drafts until Admin enables them."
        size="lg"
      >
        <form className="space-y-4" onSubmit={saveService}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label="Service Name" required>
              <Input
                value={svcForm.name}
                onChange={(e) => setSvcForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="e.g. Website Development"
                required
              />
            </FormField>
            <FormField label="Category">
              <SelectNative
                value={svcForm.categoryId}
                onChange={(e) => setSvcForm((p) => ({ ...p, categoryId: e.target.value }))}
              >
                <option value="">Uncategorised</option>
                {initialCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </SelectNative>
            </FormField>
            <FormField label="Billing Model">
              <SelectNative
                value={svcForm.billingModel}
                onChange={(e) => setSvcForm((p) => ({ ...p, billingModel: e.target.value as typeof svcForm.billingModel }))}
              >
                <option value="">Select billing model</option>
                {SERVICE_BILLING_MODELS.map((m) => (
                  <option key={m} value={m}>
                    {SERVICE_BILLING_LABELS[m]}
                  </option>
                ))}
              </SelectNative>
            </FormField>
            <FormField label="Estimated Duration (days)">
              <Input
                type="number"
                min={1}
                value={svcForm.estimatedDurationDays}
                onChange={(e) => setSvcForm((p) => ({ ...p, estimatedDurationDays: e.target.value }))}
                placeholder="e.g. 30"
              />
            </FormField>
            <FormField label="Responsible Department">
              <SelectNative
                value={svcForm.departmentId}
                onChange={(e) => setSvcForm((p) => ({ ...p, departmentId: e.target.value }))}
              >
                <option value="">None</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </SelectNative>
            </FormField>
            <FormField label="Responsible Team">
              <SelectNative
                value={svcForm.teamId}
                onChange={(e) => setSvcForm((p) => ({ ...p, teamId: e.target.value }))}
              >
                <option value="">None</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </SelectNative>
            </FormField>
            <FormField label="Default Manager">
              <SelectNative
                value={svcForm.defaultManagerId}
                onChange={(e) => setSvcForm((p) => ({ ...p, defaultManagerId: e.target.value }))}
              >
                <option value="">None</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.fullName} {e.employeeCode ? `(${e.employeeCode})` : ""}
                  </option>
                ))}
              </SelectNative>
            </FormField>
            <FormField label="Service Type">
              <Input
                value={svcForm.serviceType}
                onChange={(e) => setSvcForm((p) => ({ ...p, serviceType: e.target.value }))}
                placeholder="e.g. Retainer, Development, Consulting"
              />
            </FormField>
          </div>

          <FormField label="Short Description">
            <Input
              value={svcForm.description}
              onChange={(e) => setSvcForm((p) => ({ ...p, description: e.target.value }))}
              placeholder="Concise pitch summary visible in selectors and proposals"
            />
          </FormField>

          <FormField label="Detailed Scope">
            <Textarea
              rows={3}
              value={svcForm.details}
              onChange={(e) => setSvcForm((p) => ({ ...p, details: e.target.value }))}
              placeholder="Standard inclusions, assumptions, SLA or client prerequisites"
            />
          </FormField>

          {/* Deliverables editor */}
          <div className="space-y-2 rounded-md border border-border p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Standard Deliverables
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setDeliverables((p) => [...p, { name: "", description: "", defaultQuantity: "1", unit: "" }])
                }
              >
                <Plus /> Add Deliverable
              </Button>
            </div>
            {deliverables.map((d, i) => (
              <div key={i} className="grid grid-cols-1 gap-2 border-t border-border pt-2 sm:grid-cols-12">
                <Input
                  className="sm:col-span-5"
                  placeholder="Deliverable name"
                  value={d.name}
                  onChange={(e) =>
                    setDeliverables((p) => p.map((x, idx) => (idx === i ? { ...x, name: e.target.value } : x)))
                  }
                />
                <Input
                  className="sm:col-span-2"
                  type="number"
                  placeholder="Qty"
                  value={d.defaultQuantity}
                  onChange={(e) =>
                    setDeliverables((p) =>
                      p.map((x, idx) => (idx === i ? { ...x, defaultQuantity: e.target.value } : x))
                    )
                  }
                />
                <Input
                  className="sm:col-span-4"
                  placeholder="Unit (e.g. pages, posts/mo)"
                  value={d.unit}
                  onChange={(e) =>
                    setDeliverables((p) => p.map((x, idx) => (idx === i ? { ...x, unit: e.target.value } : x)))
                  }
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setDeliverables((p) => p.filter((_, idx) => idx !== i))}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setSvcOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === "svc"}>
              {svcForm.id ? "Save Service" : "Create Service"}
            </Button>
          </div>
        </form>
      </Drawer>

      {/* Effective-Dated Pricing Drawer */}
      <Drawer
        open={Boolean(priceService)}
        onClose={() => setPriceService(null)}
        title={priceService ? `Pricing Guidance · ${priceService.name}` : "Pricing Guidance"}
        description="Catalogue prices are commercial guidance only; issued proposals lock their own snapshot."
        size="lg"
      >
        <form className="space-y-4" onSubmit={savePricing}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label="Billing Model" required>
              <SelectNative
                value={priceForm.billingModel}
                onChange={(e) =>
                  setPriceForm((p) => ({ ...p, billingModel: e.target.value as ServiceBillingModel }))
                }
              >
                {SERVICE_BILLING_MODELS.map((m) => (
                  <option key={m} value={m}>
                    {SERVICE_BILLING_LABELS[m]}
                  </option>
                ))}
              </SelectNative>
            </FormField>
            <FormField label="Effective From" required>
              <Input
                type="date"
                value={priceForm.effectiveFrom}
                onChange={(e) => setPriceForm((p) => ({ ...p, effectiveFrom: e.target.value }))}
                required
              />
            </FormField>
            <FormField label="Base Guidance Price (INR)">
              <Input
                type="number"
                min={0}
                value={priceForm.basePriceInr}
                onChange={(e) => setPriceForm((p) => ({ ...p, basePriceInr: e.target.value }))}
                placeholder="e.g. 50000"
              />
            </FormField>
            <FormField label="Minimum Value (INR)">
              <Input
                type="number"
                min={0}
                value={priceForm.minimumValueInr}
                onChange={(e) => setPriceForm((p) => ({ ...p, minimumValueInr: e.target.value }))}
                placeholder="Optional floor"
              />
            </FormField>
          </div>
          <FormField label="Tax / Billing Note">
            <Input
              value={priceForm.taxNote}
              onChange={(e) => setPriceForm((p) => ({ ...p, taxNote: e.target.value }))}
              placeholder="e.g. +18% GST extra"
            />
          </FormField>
          <FormField label="Reason for Price Version" required>
            <Input
              value={priceForm.reason}
              onChange={(e) => setPriceForm((p) => ({ ...p, reason: e.target.value }))}
              placeholder="e.g. Q3 standard rate revision"
              required
              minLength={3}
            />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setPriceService(null)}>
              Close
            </Button>
            <Button type="submit" loading={busyId === "price"}>
              Save New Price Version
            </Button>
          </div>
        </form>

        <div className="mt-6 border-t border-border pt-4">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Version History</h3>
          {loadingPriceHist ? (
            <p className="text-xs text-muted-foreground">Loading versions…</p>
          ) : priceHistory.length === 0 ? (
            <p className="text-xs text-muted-foreground">No pricing versions recorded yet.</p>
          ) : (
            <div className="space-y-2">
              {priceHistory.map((v) => (
                <div key={String(v.id)} className="rounded border border-border p-2.5 text-xs">
                  <div className="flex items-center justify-between font-medium">
                    <span>
                      v{String(v.version)} ·{" "}
                      {v.base_price_paise != null ? formatInrFromPaise(Number(v.base_price_paise)) : "Custom"}
                    </span>
                    <span className="text-muted-foreground">From {String(v.effective_from)}</span>
                  </div>
                  <p className="mt-1 text-muted-foreground">{String(v.reason)}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </Drawer>

      {/* Workflow Task Templates Drawer */}
      <Drawer
        open={Boolean(wfService)}
        onClose={() => setWfService(null)}
        title={wfService ? `Workflow Task Templates · ${wfService.name}` : "Workflow Templates"}
        description="These tasks can be generated automatically into Projects assigned to any employee role."
        size="lg"
      >
        <form className="space-y-4" onSubmit={saveWorkflowTemplates}>
          {wfDrafts.map((t, idx) => (
            <div key={idx} className="space-y-2 rounded-md border border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">Task #{idx + 1}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setWfDrafts((p) => p.filter((_, i) => i !== idx))}
                >
                  <Trash2 className="text-[var(--danger)]" />
                </Button>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <FormField label="Task Title" required>
                  <Input
                    value={t.taskTitle}
                    onChange={(e) =>
                      setWfDrafts((p) => p.map((x, i) => (i === idx ? { ...x, taskTitle: e.target.value } : x)))
                    }
                    placeholder="e.g. Wireframes & UI Sign-off"
                  />
                </FormField>
                <FormField label="Work Type">
                  <SelectNative
                    value={t.workType}
                    onChange={(e) =>
                      setWfDrafts((p) => p.map((x, i) => (i === idx ? { ...x, workType: e.target.value } : x)))
                    }
                  >
                    {WORK_TYPES.map((wt) => (
                      <option key={wt} value={wt}>
                        {wt.replace(/_/g, " ")}
                      </option>
                    ))}
                  </SelectNative>
                </FormField>
                <FormField label="Due After Start (days)">
                  <Input
                    type="number"
                    min={0}
                    max={365}
                    value={t.relativeDueDays}
                    onChange={(e) =>
                      setWfDrafts((p) => p.map((x, i) => (i === idx ? { ...x, relativeDueDays: e.target.value } : x)))
                    }
                  />
                </FormField>
                <FormField label="Est. Minutes">
                  <Input
                    type="number"
                    min={1}
                    value={t.estimatedMinutes}
                    onChange={(e) =>
                      setWfDrafts((p) => p.map((x, i) => (i === idx ? { ...x, estimatedMinutes: e.target.value } : x)))
                    }
                    placeholder="e.g. 120"
                  />
                </FormField>
              </div>
              <FormField label="Default Role Hint">
                <Input
                  value={t.defaultRoleHint}
                  onChange={(e) =>
                    setWfDrafts((p) => p.map((x, i) => (i === idx ? { ...x, defaultRoleHint: e.target.value } : x)))
                  }
                  placeholder="e.g. Designer, Developer, Operations"
                />
              </FormField>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={t.reviewRequired}
                  onChange={(e) =>
                    setWfDrafts((p) => p.map((x, i) => (i === idx ? { ...x, reviewRequired: e.target.checked } : x)))
                  }
                />
                Require Manager Review before completion
              </label>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setWfDrafts((p) => [
                ...p,
                {
                  taskTitle: "",
                  description: "",
                  workType: "operations",
                  acceptanceCriteria: "",
                  estimatedMinutes: "",
                  defaultRoleHint: "",
                  relativeDueDays: "7",
                  reviewRequired: true,
                  isActive: true
                }
              ])
            }
          >
            <Plus /> Add Workflow Task
          </Button>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setWfService(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === "wf"}>
              Save Workflow Templates
            </Button>
          </div>
        </form>
      </Drawer>

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDeleteService}
        title="Delete Unused Service?"
        description={
          deleteTarget
            ? `Permanently delete "${deleteTarget.name}" (${deleteTarget.code})? Services referenced by any lead, deal, proposal, or project cannot be deleted.`
            : ""
        }
        confirmLabel="Delete Service"
        danger
        busy={busyId === deleteTarget?.id}
      />
    </div>
  );
}
