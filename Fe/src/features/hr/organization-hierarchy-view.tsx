"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Network, Search, Users } from "lucide-react";
import { routes, ROLE_LABELS, type AppRole, type EmploymentStatus } from "@esperance/ba/shared";
import { EmployeeAvatar } from "@/components/shared/attendance-presence";
import { StatusBadge } from "@/components/shared/kpi-card";
import { Button, Card, CardContent, EmptyState, Input, SelectNative } from "@/components/ui/primitives";

export interface HierarchyMember {
  id: string;
  employee_code: string;
  full_name: string;
  designation: string | null;
  department: string | null;
  department_id: string | null;
  team_id: string | null;
  reporting_manager_id: string | null;
  employment_status: EmploymentStatus;
  role: AppRole;
  avatar_file_id: string | null;
  work_location_base: string | null;
  joining_date: string | null;
}

interface TreeNode extends HierarchyMember {
  teamName: string | null;
  managerName: string | null;
  children: TreeNode[];
}

export function OrganizationHierarchyView({
  members,
  teams,
  departments
}: {
  members: HierarchyMember[];
  teams: Array<{ id: string; name: string }>;
  departments: Array<{ id: string; name: string }>;
}) {
  const [search, setSearch] = React.useState("");
  const [departmentFilter, setDepartmentFilter] = React.useState("all");
  const [collapsedIds, setCollapsedIds] = React.useState<Set<string>>(() => new Set());

  const teamMap = React.useMemo(() => new Map(teams.map((t) => [t.id, t.name])), [teams]);
  const memberById = React.useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  const { roots, totalNodes, managerCount } = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    const visible = members.filter((m) => {
      if (departmentFilter !== "all" && (m.department || "") !== departmentFilter) return false;
      if (!q) return true;
      return (
        m.full_name.toLowerCase().includes(q) ||
        m.employee_code.toLowerCase().includes(q) ||
        (m.designation || "").toLowerCase().includes(q) ||
        (m.department || "").toLowerCase().includes(q)
      );
    });

    const nodeMap = new Map<string, TreeNode>();
    for (const m of visible) {
      const mgr = m.reporting_manager_id ? memberById.get(m.reporting_manager_id) : null;
      nodeMap.set(m.id, {
        ...m,
        teamName: m.team_id ? (teamMap.get(m.team_id) ?? null) : null,
        managerName: mgr ? mgr.full_name : null,
        children: []
      });
    }

    const topNodes: TreeNode[] = [];
    for (const node of nodeMap.values()) {
      if (node.reporting_manager_id && nodeMap.has(node.reporting_manager_id) && node.reporting_manager_id !== node.id) {
        nodeMap.get(node.reporting_manager_id)!.children.push(node);
      } else {
        topNodes.push(node);
      }
    }

    const sortRec = (list: TreeNode[]) => {
      list.sort((a, b) => a.full_name.localeCompare(b.full_name));
      for (const n of list) sortRec(n.children);
    };
    sortRec(topNodes);

    const mgrCount = Array.from(nodeMap.values()).filter((n) => n.children.length > 0).length;
    return { roots: topNodes, totalNodes: nodeMap.size, managerCount: mgrCount };
  }, [members, departmentFilter, search, teamMap, memberById]);

  const toggleNode = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const expandAll = () => setCollapsedIds(new Set());
  const collapseAll = () => {
    const withKids = new Set<string>();
    const visit = (n: TreeNode) => {
      if (n.children.length > 0) {
        withKids.add(n.id);
        n.children.forEach(visit);
      }
    };
    roots.forEach(visit);
    setCollapsedIds(withKids);
  };

  const renderNode = (node: TreeNode, depth: number) => {
    const hasChildren = node.children.length > 0;
    const isExpanded = !collapsedIds.has(node.id);
    const href = routes.employee({ id: node.id, code: node.employee_code });

    return (
      <div key={node.id} className="space-y-2">
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5 transition-colors hover:bg-[var(--hover-bg)]"
          style={{ marginLeft: `${Math.min(depth, 6) * 20}px` }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {hasChildren ? (
              <button
                type="button"
                onClick={() => toggleNode(node.id)}
                aria-label={isExpanded ? `Collapse ${node.full_name}` : `Expand ${node.full_name}`}
                aria-expanded={isExpanded}
                className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              </button>
            ) : (
              <span className="inline-block w-6 shrink-0" />
            )}
            <EmployeeAvatar name={node.full_name} avatarFileId={node.avatar_file_id} size="sm" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Link href={href} className="font-medium text-foreground hover:text-primary hover:underline">
                  {node.full_name}
                </Link>
                <span className="font-mono text-xs text-muted-foreground">{node.employee_code}</span>
              </div>
              <p className="truncate text-xs text-secondary-foreground">
                {[node.designation || ROLE_LABELS[node.role], node.department, node.teamName]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {node.managerName ? (
              <span className="hidden text-muted-foreground sm:inline">
                Reports to <strong className="text-foreground">{node.managerName}</strong>
              </span>
            ) : (
              <span className="hidden text-muted-foreground sm:inline">Top-Level Node</span>
            )}
            {hasChildren ? (
              <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 font-medium text-foreground">
                <Users className="h-3 w-3" /> {node.children.length} direct
              </span>
            ) : null}
            <StatusBadge value={node.employment_status} domain="employee" />
          </div>
        </div>
        {hasChildren && isExpanded ? node.children.map((child) => renderNode(child, depth + 1)) : null}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Employees in Hierarchy</p>
            <p className="mt-1 text-2xl font-semibold text-foreground">{totalNodes}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Reporting Leads / Managers</p>
            <p className="mt-1 text-2xl font-semibold text-foreground">{managerCount}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Active Departments</p>
            <p className="mt-1 text-2xl font-semibold text-foreground">{departments.length}</p>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              aria-label="Search hierarchy"
              placeholder="Search name, ID, title..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8"
            />
          </div>
          <SelectNative
            aria-label="Filter hierarchy by department"
            value={departmentFilter}
            onChange={(e) => setDepartmentFilter(e.target.value)}
            className="w-48"
          >
            <option value="all">All Departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.name}>{d.name}</option>
            ))}
          </SelectNative>
        </div>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" onClick={expandAll}>Expand All</Button>
          <Button type="button" size="sm" variant="outline" onClick={collapseAll}>Collapse All</Button>
        </div>
      </div>

      {roots.length === 0 ? (
        <EmptyState
          icon={Network}
          title="No reporting hierarchy records match"
          description="Try clearing the search or department filter."
        />
      ) : (
        <div className="space-y-2">{roots.map((r) => renderNode(r, 0))}</div>
      )}
    </div>
  );
}
