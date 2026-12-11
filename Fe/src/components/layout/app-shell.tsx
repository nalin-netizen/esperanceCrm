"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  AlarmClock,
  SlidersHorizontal,
  ArrowLeftRight,
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  Calendar,
  CalendarCheck2,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Clock,
  CreditCard,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  Gauge,
  Home,
  Inbox,
  KanbanSquare,
  LayoutDashboard,
  LogOut,
  Menu,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  PhoneCall,
  Search,
  Settings,
  ShieldCheck,
  Target,
  TrendingUp,
  User,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  X
} from "lucide-react";
import { MESSAGES, ROLE_DASHBOARD_PATHS, ROLE_LABELS, ROLE_SHORT_LABELS, routes, type ActorContext } from "@esperance/ba/shared";
import { flattenAuthorizedNavigationLinks, type NavGroup, type NavItem } from "@/lib/navigation";
import { buildBreadcrumbs } from "@/lib/breadcrumbs";
import { RecordTitleProvider, useRecordTitle } from "@/components/layout/record-crumb";
import { ActorProvider } from "@/components/shared/permission-guard";
import { createBrowserSupabaseClient, isBrowserSupabaseConfigured } from "@/lib/supabase/client";
import { EsperanceLogo } from "@/components/shared/esperance-logo";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { HeaderAttendanceControls } from "@/features/attendance/header-attendance-controls";
import { Badge, Button, Input } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  AlarmClock,
  SlidersHorizontal,
  FolderKanban,
  Home,
  Inbox,
  CalendarDays,
  KanbanSquare,
  LayoutDashboard,
  Bell,
  Target,
  Building2,
  UserPlus,
  ArrowLeftRight,
  PhoneCall,
  Calendar,
  Briefcase,
  FileText,
  CheckCircle2,
  FileSpreadsheet,
  ClipboardCheck,
  Gauge,
  TrendingUp,
  BarChart3,
  Users,
  UserCheck,
  Network,
  ShieldCheck,
  Settings,
  Clock,
  CalendarCheck2,
  CreditCard,
  Activity,
  Wallet
};

interface SearchResultPayload {
  leads: Array<{ id: string; lead_code: string; company_name: string; status: string }>;
  clients: Array<{ client_id: string; client_code: string; company_name: string; status: string }>;
  deals: Array<{ id: string; deal_code: string; title: string; stage: string }>;
  employees: Array<{ id: string; employee_code: string; full_name: string; role: string }>;
}

const SIDEBAR_STORAGE_KEY = "eos_sidebar_collapsed";
const RECENT_SEARCHES_KEY_PREFIX = "eos_recent_searches_";

export function AppShell({
  actor,
  navGroups,
  notificationBadge,
  quickCreate,
  children
}: {
  actor: ActorContext;
  navGroups: NavGroup[];
  /** Global "Create" menu (built on the server from the actor's permissions). */
  quickCreate?: React.ReactNode;
  /** Server-streamed unread badge (rendered inside a Suspense boundary). */
  notificationBadge?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [profileOpen, setProfileOpen] = React.useState(false);
  const [expandedGroups, setExpandedGroups] = React.useState<Record<string, boolean>>({});
  const [expandedParents, setExpandedParents] = React.useState<Record<string, boolean>>({});

  const [searchOpen, setSearchOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [searchResults, setSearchResults] = React.useState<SearchResultPayload | null>(null);
  const [recentSearches, setRecentSearches] = React.useState<string[]>([]);
  const profileMenuRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!profileOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [profileOpen]);

  const recentSearchesKey = `${RECENT_SEARCHES_KEY_PREFIX}${actor.userId}`;
  // Feature Control: hide global search when it is switched off (the API refuses it too).
  const searchEnabled = !(actor.unavailableFeatures ?? []).includes("system.global_search");

  React.useEffect(() => {
    try {
      const savedCollapsed = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
      if (savedCollapsed === "true") setCollapsed(true);
      const savedRecent = window.localStorage.getItem(recentSearchesKey);
      if (savedRecent) setRecentSearches(JSON.parse(savedRecent) as string[]);
    } catch {
      // ignore storage errors
    }
  }, [recentSearchesKey]);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (searchEnabled && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setSearchOpen(false);
        setProfileOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [searchEnabled]);

  React.useEffect(() => {
    if (!searchOpen || searchQuery.trim().length < 2) {
      setSearchResults(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(searchQuery.trim())}`, {
          signal: controller.signal,
          cache: "no-store"
        });
        if (res.ok) {
          setSearchResults((await res.json()) as SearchResultPayload);
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          // ignore transient search errors
        }
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchOpen, searchQuery]);

  const recordSearchTerm = (term: string) => {
    const cleaned = term.trim();
    if (cleaned.length < 2) return;
    const next = [cleaned, ...recentSearches.filter((t) => t !== cleaned)].slice(0, 5);
    setRecentSearches(next);
    try {
      window.localStorage.setItem(recentSearchesKey, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const handleLogout = async () => {
    try {
      try {
        for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
          const k = window.localStorage.key(i);
          if (k && (k.startsWith(RECENT_SEARCHES_KEY_PREFIX) || k.startsWith("eos_recent_searches") || k.startsWith("eos_daily_update_draft_"))) {
            window.localStorage.removeItem(k);
          }
        }
      } catch {
        // ignore storage errors
      }
      await fetch("/api/auth/logout", { method: "POST" });
      if (isBrowserSupabaseConfigured()) {
        const supabase = createBrowserSupabaseClient();
        await supabase.auth.signOut();
      }
    } finally {
      // Deliberate hard navigation: discards the client router cache and all
      // in-memory React state that may hold the previous employee's data.
      window.location.replace("/login");
    }
  };

  const toggleGroup = (title: string) => {
    setExpandedGroups((prev) => ({ ...prev, [title]: prev[title] === false }));
  };

  const toggleParent = (id: string) => {
    setExpandedParents((prev) => ({ ...prev, [id]: prev[id] !== true }));
  };

  const isHrefActive = React.useCallback(
    (href: string, exactOnly = false) => {
      const cleanHref = href.split("?")[0] ?? href;
      if (pathname === cleanHref) return true;
      if (exactOnly || cleanHref === "/hr" || cleanHref.endsWith("/dashboard")) return false;
      return pathname.startsWith(`${cleanHref}/`);
    },
    [pathname]
  );

  React.useEffect(() => {
    const activeParentIds: string[] = [];
    for (const g of navGroups) {
      for (const item of g.items) {
        if (item.children?.some((c) => isHrefActive(c.href))) {
          activeParentIds.push(item.id);
        }
      }
    }
    if (activeParentIds.length > 0) {
      setExpandedParents((prev) => {
        const next = { ...prev };
        for (const id of activeParentIds) next[id] = true;
        return next;
      });
    }
  }, [navGroups, isHrefActive]);

  const initials = actor.fullName
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");

  const matchingPages = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return flattenAuthorizedNavigationLinks(navGroups)
      .filter((i) => i.label.toLowerCase().includes(q))
      .slice(0, 6);
  }, [navGroups, searchQuery]);

  const renderNavLeaf = (href: string, label: string, iconName: string, isCollapsed: boolean, nested = false) => {
    const Icon = ICON_MAP[iconName] ?? LayoutDashboard;
    const active = isHrefActive(href);
    return (
      <Link
        href={href}
        onClick={() => setMobileOpen(false)}
        title={isCollapsed ? label : undefined}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 text-[13px] font-medium transition-colors duration-150",
          nested && !isCollapsed && "pl-8 text-[12.5px]",
          active
            ? "bg-accent text-accent-foreground"
            : "text-secondary-foreground hover:bg-[var(--hover-bg)] hover:text-foreground",
          isCollapsed && "justify-center px-2"
        )}
      >
        <Icon
          className={cn(
            nested ? "h-4 w-4 shrink-0 stroke-[1.75]" : "h-5 w-5 shrink-0 stroke-[1.75]",
            active ? "text-accent-foreground" : "text-muted-foreground"
          )}
        />
        {!isCollapsed ? <span className="truncate">{label}</span> : null}
      </Link>
    );
  };

  const renderNavItem = (item: NavItem, isCollapsed: boolean) => {
    if (!item.children || item.children.length === 0) {
      if (!item.href) return null;
      return <li key={item.id}>{renderNavLeaf(item.href, item.label, item.icon, isCollapsed)}</li>;
    }

    const childActive = item.children.some((c) => isHrefActive(c.href));
    if (isCollapsed) {
      const firstChild = item.children[0];
      if (!firstChild) return null;
      return <li key={item.id}>{renderNavLeaf(firstChild.href, item.label, item.icon, true)}</li>;
    }

    const open = expandedParents[item.id] === true || childActive;
    const Icon = ICON_MAP[item.icon] ?? LayoutDashboard;

    return (
      <li key={item.id} className="space-y-0.5">
        <button
          type="button"
          onClick={() => toggleParent(item.id)}
          aria-expanded={open}
          className={cn(
            "flex w-full items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 text-[13px] font-medium transition-colors duration-150",
            childActive
              ? "bg-[var(--hover-bg)] text-foreground"
              : "text-secondary-foreground hover:bg-[var(--hover-bg)] hover:text-foreground"
          )}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <Icon className={cn("h-5 w-5 shrink-0 stroke-[1.75]", childActive ? "text-primary" : "text-muted-foreground")} />
            <span className="truncate">{item.label}</span>
          </span>
          {open ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
        </button>
        {open ? (
          <ul className="space-y-0.5">
            {item.children.map((child) => (
              <li key={child.id}>{renderNavLeaf(child.href, child.label, child.icon, false, true)}</li>
            ))}
          </ul>
        ) : null}
      </li>
    );
  };

  const renderSidebarLinks = (isCollapsed: boolean) => (
    <nav aria-label="Primary navigation" className="flex-1 space-y-4 overflow-y-auto px-2.5 py-3">
      {navGroups.map((group) => {
        const isGroupOpen = expandedGroups[group.title] !== false;
        return (
          <div key={group.id}>
            {!isCollapsed ? (
              <button
                type="button"
                onClick={() => toggleGroup(group.title)}
                className="mb-1 flex w-full items-center justify-between px-2 py-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:text-secondary-foreground"
              >
                <span>{group.title}</span>
                {isGroupOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              </button>
            ) : null}
            {isGroupOpen || isCollapsed ? (
              <ul className="space-y-0.5">
                {group.items.map((item) => renderNavItem(item, isCollapsed))}
              </ul>
            ) : null}
          </div>
        );
      })}
    </nav>
  );

  return (
    <ActorProvider actor={actor}>
    <RecordTitleProvider>
    <div className="flex min-h-screen bg-background text-foreground">
      {/* Desktop Sidebar (232px expanded / 64px collapsed) */}
      <aside
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 flex-col border-r border-border bg-sidebar transition-all duration-150 lg:flex",
          collapsed ? "w-[64px]" : "w-[232px]"
        )}
      >
        <div
          className={cn(
            "flex h-14 items-center border-b border-border",
            collapsed ? "justify-center px-2" : "justify-between px-3"
          )}
        >
          <Link href={ROLE_DASHBOARD_PATHS[actor.role] ?? "/dashboard"} className="flex items-center gap-2 overflow-hidden" aria-label="Esperance Dashboard">
            <EsperanceLogo compact={collapsed} />
          </Link>
          {!collapsed ? (
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="rounded-[6px] p-1 text-muted-foreground hover:bg-[var(--hover-bg)] hover:text-foreground"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          ) : null}
        </div>
        {collapsed ? (
          <div className="flex justify-center border-b border-border py-1.5">
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label="Expand sidebar"
              title="Expand sidebar"
              className="rounded-[6px] p-1.5 text-muted-foreground hover:bg-[var(--hover-bg)] hover:text-foreground"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          </div>
        ) : null}
        {renderSidebarLinks(collapsed)}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div className="fixed inset-0 bg-[var(--overlay-backdrop)]" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-10 flex w-[256px] flex-col border-r border-border bg-sidebar">
            <div className="flex h-14 items-center justify-between border-b border-border px-3.5">
              <EsperanceLogo />
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation"
                className="rounded-[6px] p-1 text-muted-foreground hover:bg-[var(--hover-bg)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {renderSidebarLinks(false)}
          </aside>
        </div>
      ) : null}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-border bg-header px-3 sm:px-4 lg:px-6">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              className="rounded-[6px] p-1.5 text-secondary-foreground hover:bg-[var(--hover-bg)] lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <HeaderBreadcrumbs pathname={pathname} />
          </div>

          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            {searchEnabled ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSearchOpen(true)}
              aria-label="Search EOS"
              className="w-9 justify-center px-0 text-xs font-normal text-muted-foreground sm:w-60 sm:justify-between sm:px-3"
            >
              <span className="inline-flex items-center gap-1.5">
                <Search className="h-3.5 w-3.5" />
                <span className="sr-only truncate sm:not-sr-only">Search EOS...</span>
              </span>
              <kbd className="hidden rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-secondary-foreground sm:inline">
                Ctrl+K
              </kbd>
            </Button>
            ) : null}

            <HeaderAttendanceControls fullName={actor.fullName} />

            <span className="contents">{quickCreate}</span>

            <span className="hidden md:inline-flex"><ThemeToggle showLabel /></span>
            <span className="md:hidden"><ThemeToggle /></span>

            <Link
              href="/notifications"
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-[6px] text-secondary-foreground hover:bg-[var(--hover-bg)] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="Notifications"
              title="Notifications"
            >
              <Bell className="h-5 w-5" aria-hidden="true" />
              <span className="sr-only">Notifications</span>
              <span className="contents">{notificationBadge}</span>
            </Link>

            <div className="relative" ref={profileMenuRef}>
              <button
                type="button"
                onClick={() => setProfileOpen((p) => !p)}
                aria-label="Account menu"
                aria-expanded={profileOpen}
                aria-haspopup="menu"
                className="flex items-center gap-2 rounded-[6px] border border-border bg-card px-2 py-1 text-left hover:bg-[var(--hover-bg)]"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent text-[11px] font-semibold text-accent-foreground">
                  {initials || <User className="h-3.5 w-3.5" />}
                </span>
                <span className="hidden sm:block">
                  <span className="block text-xs font-medium leading-tight text-foreground">
                    {actor.fullName}
                  </span>
                  <span className="block text-xs leading-tight text-muted-foreground">
                    {ROLE_SHORT_LABELS[actor.role]}
                  </span>
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
              </button>

              {profileOpen ? (
                <div
                  role="menu"
                  className="absolute right-0 z-50 mt-1.5 w-72 max-w-[calc(100vw-1rem)] overflow-hidden rounded-[8px] border border-border bg-popover p-1.5 text-popover-foreground shadow-lg"
                >
                  <div className="border-b border-border px-2.5 py-2 text-xs">
                    <p className="truncate font-medium text-foreground">{actor.fullName}</p>
                    <p className="truncate text-xs text-muted-foreground">{actor.email}</p>
                    <Badge
                      tone="green"
                      className="mt-1.5 max-w-full whitespace-normal break-words text-left leading-snug"
                    >
                      {ROLE_LABELS[actor.role]}
                    </Badge>
                  </div>
                  <Link
                    href={routes.employee({ id: actor.userId, code: actor.employeeCode })}
                    onClick={() => setProfileOpen(false)}
                    className="mt-1 flex items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-xs text-secondary-foreground hover:bg-[var(--hover-bg)] hover:text-foreground"
                  >
                    <User className="h-3.5 w-3.5" /> My Profile
                  </Link>
                  <Link
                    href={routes.dailyReports}
                    onClick={() => setProfileOpen(false)}
                    className="flex items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-xs text-secondary-foreground hover:bg-[var(--hover-bg)] hover:text-foreground"
                  >
                    <ClipboardCheck className="h-3.5 w-3.5" /> Submit Daily Report
                  </Link>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-xs text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                  >
                    <LogOut className="h-3.5 w-3.5" /> Sign Out
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        <main id="main-content" className="mx-auto w-full max-w-[1440px] flex-1 p-4 md:p-6">{children}</main>
      </div>

      {/* Command Palette Global Search (Ctrl+K / Cmd+K) */}
      {searchOpen ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-[var(--overlay-backdrop)] px-4 pt-20" role="dialog" aria-modal="true" aria-label="Global search">
          <div className="w-full max-w-xl rounded-[10px] border border-border bg-popover text-popover-foreground shadow-xl">
            <div className="flex items-center gap-2 border-b border-border px-3.5 py-2.5">
              <Search className="h-4 w-4 text-muted-foreground" />
              <Input
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search leads, clients, deals, employees, or pages..."
                className="border-0 bg-transparent focus-visible:ring-0"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label="Close search"
                className="rounded p-1 text-muted-foreground hover:bg-[var(--hover-bg)] hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-96 overflow-y-auto p-3 text-xs">
              {matchingPages.length > 0 ? (
                <div className="mb-3">
                  <p className="mb-1 px-2 font-semibold text-muted-foreground">Pages</p>
                  {matchingPages.map((p) => (
                    <Link
                      key={p.href}
                      href={p.href}
                      onClick={() => setSearchOpen(false)}
                      className="flex items-center justify-between rounded-[6px] px-2.5 py-1.5 hover:bg-accent hover:text-accent-foreground"
                    >
                      <span className="font-medium">{p.label}</span>
                      <span className="text-xs text-muted-foreground">{p.href}</span>
                    </Link>
                  ))}
                </div>
              ) : null}

              {!searchResults && searchQuery.trim().length < 2 ? (
                <div className="space-y-3 py-2">
                  {recentSearches.length > 0 ? (
                    <div>
                      <p className="mb-1 px-2 font-semibold text-muted-foreground">Recent Searches</p>
                      <div className="flex flex-wrap gap-1.5 px-2">
                        {recentSearches.map((term) => (
                          <button
                            key={term}
                            type="button"
                            onClick={() => setSearchQuery(term)}
                            className="rounded-[6px] border border-border bg-card px-2.5 py-1 text-xs hover:bg-[var(--hover-bg)]"
                          >
                            {term}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  <p className="py-4 text-center text-muted-foreground">
                    Type at least 2 characters to search authorized records across EOS.
                  </p>
                </div>
              ) : searchResults ? (
                <div className="space-y-3">
                  {searchResults.leads.length > 0 ? (
                    <div>
                      <p className="mb-1 px-2 font-semibold text-muted-foreground">Leads</p>
                      {searchResults.leads.map((l) => (
                        <Link
                          key={l.id}
                          href={routes.lead({ id: l.id, code: l.lead_code })}
                          onClick={() => { recordSearchTerm(searchQuery); setSearchOpen(false); }}
                          className="flex items-center justify-between rounded-[6px] px-2.5 py-1.5 hover:bg-accent hover:text-accent-foreground"
                        >
                          <span className="font-medium">{l.company_name}</span>
                          <span className="font-mono text-xs text-muted-foreground">{l.lead_code}</span>
                        </Link>
                      ))}
                    </div>
                  ) : null}
                  {searchResults.clients.length > 0 ? (
                    <div>
                      <p className="mb-1 px-2 font-semibold text-muted-foreground">Clients</p>
                      {searchResults.clients.map((c) => (
                        <Link
                          key={c.client_id}
                          href={routes.client({ id: c.client_id, code: c.client_code })}
                          onClick={() => { recordSearchTerm(searchQuery); setSearchOpen(false); }}
                          className="flex items-center justify-between rounded-[6px] px-2.5 py-1.5 hover:bg-accent hover:text-accent-foreground"
                        >
                          <span className="font-medium">{c.company_name}</span>
                          <span className="font-mono text-xs text-muted-foreground">{c.client_code}</span>
                        </Link>
                      ))}
                    </div>
                  ) : null}
                  {searchResults.deals.length > 0 ? (
                    <div>
                      <p className="mb-1 px-2 font-semibold text-muted-foreground">Deals</p>
                      {searchResults.deals.map((d) => (
                        <Link
                          key={d.id}
                          href="/deals"
                          onClick={() => { recordSearchTerm(searchQuery); setSearchOpen(false); }}
                          className="flex items-center justify-between rounded-[6px] px-2.5 py-1.5 hover:bg-accent hover:text-accent-foreground"
                        >
                          <span className="font-medium">{d.title}</span>
                          <span className="font-mono text-xs text-muted-foreground">{d.deal_code}</span>
                        </Link>
                      ))}
                    </div>
                  ) : null}
                  {searchResults.employees.length > 0 ? (
                    <div>
                      <p className="mb-1 px-2 font-semibold text-muted-foreground">Employees</p>
                      {searchResults.employees.map((e) => (
                        <Link
                          key={e.id}
                          href={routes.employee({ id: e.id, code: e.employee_code })}
                          onClick={() => { recordSearchTerm(searchQuery); setSearchOpen(false); }}
                          className="flex items-center justify-between rounded-[6px] px-2.5 py-1.5 hover:bg-accent hover:text-accent-foreground"
                        >
                          <span className="font-medium">{e.full_name}</span>
                          <span className="font-mono text-xs text-muted-foreground">{e.employee_code}</span>
                        </Link>
                      ))}
                    </div>
                  ) : null}
                  {matchingPages.length === 0 &&
                  searchResults.leads.length === 0 &&
                  searchResults.clients.length === 0 &&
                  searchResults.deals.length === 0 &&
                  searchResults.employees.length === 0 ? (
                    <p className="py-6 text-center text-muted-foreground">
                      {MESSAGES.noSearchResults}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
    </RecordTitleProvider>
    </ActorProvider>
  );
}

function HeaderBreadcrumbs({ pathname }: { pathname: string }) {
  const recordTitle = useRecordTitle();
  const crumbs = buildBreadcrumbs(pathname, recordTitle);
  if (crumbs.length === 0) return null;
  return (
    <nav aria-label="Breadcrumb" className="hidden min-w-0 sm:block">
      <ol className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        {crumbs.map((crumb, idx) => {
          const isLast = idx === crumbs.length - 1;
          return (
            <li key={idx} className="flex min-w-0 items-center gap-1.5">
              {idx > 0 ? <span aria-hidden="true">/</span> : null}
              {crumb.href ? (
                <Link href={crumb.href} className="truncate hover:text-foreground">
                  {crumb.label}
                </Link>
              ) : (
                <span
                  className={cn("max-w-[16rem] truncate", isLast && "font-medium text-foreground")}
                  aria-current={isLast ? "page" : undefined}
                >
                  {crumb.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
