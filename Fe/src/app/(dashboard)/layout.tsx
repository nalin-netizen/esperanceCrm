import { Suspense } from "react";
import { redirect } from "next/navigation";
import { canPerform, getPermissionScope, NotificationService, type ActorContext, type ServiceContext } from "@esperance/ba";
import { QuickCreate, type QuickCreateLink } from "@/features/workspace/quick-create";
import { AppShell } from "@/components/layout/app-shell";
import { getAuthorizedNavigation } from "@/lib/navigation";
import { requireServiceContext } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Streams in after the shell: the sidebar/header no longer wait for the unread
 * count query. Count-only (HEAD) request — no notification rows are fetched.
 */
async function UnreadNotificationsBadge({ ctx }: { ctx: ServiceContext }) {
  const count = await NotificationService.countUnread(ctx).catch(() => 0);
  if (count <= 0) return null;
  return (
    <span className="absolute right-0.5 top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--danger)] px-1 text-[11px] font-semibold leading-none text-[var(--danger-foreground)]">
      {count > 99 ? "99+" : count}
      <span className="sr-only"> unread</span>
    </span>
  );
}

/** Create flows offered in the header, filtered by the server-side permission matrix. */
function quickCreateLinks(actor: ActorContext): QuickCreateLink[] {
  const links: Array<QuickCreateLink & { allowed: boolean }> = [
    { label: "Lead", href: "/leads?create=1", description: "Add a new lead", allowed: canPerform(actor, "lead:create") },
    { label: "Prospect registration", href: "/clients/register", description: "Register a qualified prospect", allowed: canPerform(actor, "client:register_prospect") },
    { label: "Activity or follow-up", href: "/activities", description: "Log a call, email or follow-up", allowed: canPerform(actor, "activity:create") },
    { label: "Meeting", href: "/meetings", description: "Schedule a client meeting", allowed: canPerform(actor, "meeting:manage") },
    { label: "Deal or proposal", href: "/deals", description: "Open the sales pipeline", allowed: canPerform(actor, "deal:write") },
    { label: "Daily update", href: "/daily-updates", description: "Submit today's report", allowed: canPerform(actor, "daily_update:submit") },
    { label: "Employee account", href: "/employees", description: "Admin-only account provisioning", allowed: canPerform(actor, "user:create") }
  ];
  return links.filter((l) => l.allowed).map(({ allowed: _allowed, ...l }) => l);
}

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  // Memoized per request (React cache) — the page's own requireServiceContext
  // call reuses this result instead of re-verifying the session.
  const ctx = await requireServiceContext();
  if (ctx.actor.mustChangePassword) {
    redirect("/change-password");
  }
  const navGroups = getAuthorizedNavigation(ctx.actor);

  return (
    <AppShell
      actor={ctx.actor}
      navGroups={navGroups}
      quickCreate={
        <QuickCreate
          key="quick-create"
          links={quickCreateLinks(ctx.actor)}
          canAssign={["limited", "team", "all"].includes(getPermissionScope(ctx.actor, "employee:read_directory"))}
        />
      }
      notificationBadge={
        <Suspense key="notifications-badge" fallback={null}>
          <UnreadNotificationsBadge ctx={ctx} />
        </Suspense>
      }
    >
      {children}
    </AppShell>
  );
}
