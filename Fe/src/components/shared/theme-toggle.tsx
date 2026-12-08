"use client";

import * as React from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { cn } from "@/lib/utils";

export function ThemeToggle({
  showLabel = false,
  className
}: {
  showLabel?: boolean;
  className?: string;
}) {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const isDark = mounted && resolvedTheme === "dark";
  const nextTheme = isDark ? "light" : "dark";
  const tooltipText = mounted
    ? isDark
      ? "Dark Mode active — Switch to Light Mode"
      : "Light Mode active — Switch to Dark Mode"
    : "Toggle color theme";

  return (
    <button
      type="button"
      onClick={() => setTheme(nextTheme)}
      aria-label={tooltipText}
      aria-pressed={isDark}
      title={tooltipText}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-[6px] border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-secondary-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
    >
      {mounted ? (
        isDark ? (
          <Sun className="h-4 w-4 text-primary" aria-hidden="true" />
        ) : (
          <Moon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        )
      ) : (
        <Moon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
      )}
      {showLabel ? (
        <span className="hidden sm:inline">
          {mounted ? (isDark ? "Dark" : "Light") : "Theme"}
        </span>
      ) : null}
    </button>
  );
}
