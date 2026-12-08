import Link from "next/link";
import { CalendarDays, Home, Inbox, KanbanSquare } from "lucide-react";
import { tabButtonClass } from "@/components/ui/primitives";

const DOCK = [
  { key: "workspace", href: "/workspace", label: "My Workspace", icon: Home },
  { key: "inbox", href: "/inbox", label: "Inbox", icon: Inbox },
  { key: "planner", href: "/planner", label: "Planner", icon: CalendarDays },
  { key: "board", href: "/board", label: "Board", icon: KanbanSquare }
] as const;

export type DockKey = (typeof DOCK)[number]["key"];

/** Compact switcher between the four personal work views. */
export function WorkspaceDock({ active }: { active: DockKey }) {
  return (
    <nav aria-label="My work views" className="flex flex-wrap gap-1 rounded-[8px] border border-border bg-card p-1">
      {DOCK.map(({ key, href, label, icon: Icon }) => (
        <Link key={key} href={href} prefetch className={tabButtonClass(active === key)} aria-current={active === key ? "page" : undefined}>
          <Icon className="h-4 w-4" aria-hidden="true" />
          {label}
        </Link>
      ))}
    </nav>
  );
}
