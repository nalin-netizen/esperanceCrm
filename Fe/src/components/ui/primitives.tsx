import * as React from "react";
import { AlertCircle, Inbox, Loader2, RotateCw, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "outline" | "ghost" | "danger";
  size?: "sm" | "md" | "lg" | "icon" | "icon-sm";
  loading?: boolean;
}

const BUTTON_VARIANTS: Record<NonNullable<ButtonProps["variant"]>, string> = {
  primary:
    "bg-primary text-primary-foreground hover:bg-[var(--primary-hover)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
  secondary:
    "border border-border bg-muted text-foreground hover:bg-[var(--hover-bg)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
  outline:
    "border border-border bg-card text-foreground hover:bg-[var(--hover-bg)] focus-visible:ring-2 focus-visible:ring-ring",
  ghost:
    "bg-transparent text-secondary-foreground hover:bg-[var(--hover-bg)] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
  danger:
    "bg-[var(--danger)] text-[var(--danger-foreground)] hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--danger)] focus-visible:ring-offset-2 focus-visible:ring-offset-background"
};

const BUTTON_SIZES: Record<NonNullable<ButtonProps["size"]>, string> = {
  sm: "h-9 px-3 text-[13px] [&_svg]:size-4",
  md: "h-10 px-4 text-sm [&_svg]:size-4",
  lg: "h-11 px-5 text-sm [&_svg]:size-[18px]",
  icon: "h-9 w-9 p-0 [&_svg]:size-[18px]",
  "icon-sm": "h-8 w-8 p-0 [&_svg]:size-4"
};

/** Class string for anything that should look like a Button (e.g. `ButtonLink`). */
export function buttonClass({
  variant = "primary",
  size = "md",
  className
}: { variant?: ButtonProps["variant"]; size?: ButtonProps["size"]; className?: string } = {}) {
  return cn(
    "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[6px] font-medium transition-colors duration-150 [&_svg]:shrink-0 disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-none aria-disabled:pointer-events-none aria-disabled:opacity-50",
    BUTTON_VARIANTS[variant],
    BUTTON_SIZES[size],
    className
  );
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    { className, variant = "primary", size = "md", type = "button", loading = false, disabled, children, ...props },
    ref
  ) => {
    return (
      <button
        ref={ref}
        type={type}
        disabled={Boolean(disabled || loading)}
        aria-busy={loading || undefined}
        className={buttonClass({ variant, size, className })}
        {...props}
      >
        {loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
        {children}
      </button>
    );
  }
);Button.displayName = "Button";

/**
 * Shared segmented tab / view-switch button style (list views, detail-page
 * tabs, settings section nav). One look for every in-page tab strip.
 */
export function tabButtonClass(active: boolean, className?: string) {
  return cn(
    "inline-flex h-9 items-center gap-2 rounded-[6px] px-3 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    active
      ? "bg-accent text-accent-foreground"
      : "text-secondary-foreground hover:bg-[var(--hover-bg)] hover:text-foreground",
    className
  );
}

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        "flex h-9 w-full rounded-[6px] border border-border bg-input px-3 py-1.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors duration-150 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/20 disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60",
        className
      )}
      {...props}
    />
  )
);
Input.displayName = "Input";

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      "flex min-h-[84px] w-full rounded-[6px] border border-border bg-input px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground transition-colors duration-150 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/20 disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60",
      className
    )}
    {...props}
  />
));
Textarea.displayName = "Textarea";

export const SelectNative = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(
      "flex h-9 w-full rounded-[6px] border border-border bg-input px-3 py-1.5 text-sm text-foreground transition-colors duration-150 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/20 disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60",
      className
    )}
    {...props}
  />
));
SelectNative.displayName = "SelectNative";

export function FormField({
  label,
  htmlFor,
  required,
  hint,
  error,
  children,
  className
}: {
  label: string;
  htmlFor?: string;
  required?: boolean;
  hint?: string;
  error?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      {label ? (
        <label htmlFor={htmlFor} className="block text-[13px] font-medium text-foreground">
          {label}
          {required ? <span className="ml-0.5 text-[var(--danger)]" aria-hidden="true">*</span> : null}
        </label>
      ) : null}
      {children}
      {error ? (
        <p className="text-xs text-[var(--danger)]" role="alert">{error}</p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-[8px] border border-border bg-card text-card-foreground shadow-[var(--shadow-xs)]",
        className
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("border-b border-border px-5 py-4", className)} {...props} />;
}

export function CardTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("text-[15px] font-semibold leading-snug text-card-foreground", className)} {...props} />;
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-5", className)} {...props} />;
}

export type BadgeTone =
  | "neutral"
  | "brand"
  | "green"
  | "success"
  | "info"
  | "warning"
  | "danger"
  | "purple"
  | "orange"
  | "cyan"
  | "emerald"
  | "pink"
  | "indigo"
  | "teal"
  | "violet"
  | "rose";

export const BADGE_TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-[var(--neutral-bg)] text-[var(--neutral)] border-[var(--neutral-border)]",
  brand: "bg-[var(--brand-bg)] text-[var(--brand)] border-[var(--brand-border)]",
  green: "bg-[var(--success-bg)] text-[var(--success)] border-[var(--success-border)]",
  success: "bg-[var(--success-bg)] text-[var(--success)] border-[var(--success-border)]",
  info: "bg-[var(--info-bg)] text-[var(--info)] border-[var(--info-border)]",
  warning: "bg-[var(--warning-bg)] text-[var(--warning)] border-[var(--warning-border)]",
  danger: "bg-[var(--danger-bg)] text-[var(--danger)] border-[var(--danger-border)]",
  purple: "bg-[var(--purple-bg)] text-[var(--purple)] border-[var(--purple-border)]",
  orange: "bg-[var(--orange-bg)] text-[var(--orange)] border-[var(--orange-border)]",
  cyan: "bg-[var(--cyan-bg)] text-[var(--cyan)] border-[var(--cyan-border)]",
  emerald: "bg-[var(--emerald-bg)] text-[var(--emerald)] border-[var(--emerald-border)]",
  pink: "bg-[var(--pink-bg)] text-[var(--pink)] border-[var(--pink-border)]",
  indigo: "bg-[var(--indigo-bg)] text-[var(--indigo)] border-[var(--indigo-border)]",
  teal: "bg-[var(--teal-bg)] text-[var(--teal)] border-[var(--teal-border)]",
  violet: "bg-[var(--violet-bg)] text-[var(--violet)] border-[var(--violet-border)]",
  rose: "bg-[var(--rose-bg)] text-[var(--rose)] border-[var(--rose-border)]"
};

export function Badge({
  tone = "neutral",
  className,
  title,
  children
}: {
  tone?: BadgeTone;
  className?: string;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex min-h-[26px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] border px-2.5 py-1 text-xs font-medium leading-4 transition-colors",
        BADGE_TONE_CLASSES[tone] ?? BADGE_TONE_CLASSES.neutral,
        className
      )}
    >
      {children}
    </span>
  );
}

const PROGRESS_TONE_FILL: Record<BadgeTone, string> = {
  neutral: "bg-[var(--neutral)]",
  brand: "bg-primary",
  green: "bg-[var(--success)]",
  success: "bg-[var(--success)]",
  info: "bg-[var(--info)]",
  warning: "bg-[var(--warning)]",
  danger: "bg-[var(--danger)]",
  purple: "bg-[var(--purple)]",
  orange: "bg-[var(--orange)]",
  cyan: "bg-[var(--cyan)]",
  emerald: "bg-[var(--emerald)]",
  pink: "bg-[var(--pink)]",
  indigo: "bg-[var(--indigo)]",
  teal: "bg-[var(--teal)]",
  violet: "bg-[var(--violet)]",
  rose: "bg-[var(--rose)]"
};

export function ProgressBar({
  value,
  max = 100,
  tone = "brand",
  label,
  isUnknown = false
}: {
  value: number;
  max?: number;
  tone?: BadgeTone;
  label?: string;
  isUnknown?: boolean;
}) {
  const rawPct = !isUnknown && max > 0 && Number.isFinite(value) && Number.isFinite(max)
    ? Math.max(0, Number(((value / max) * 100).toFixed(1)))
    : null;
  const barPct = rawPct !== null ? Math.min(100, Math.round(rawPct)) : 0;
  const barColor = isUnknown ? "bg-muted-foreground/40" : PROGRESS_TONE_FILL[tone] ?? "bg-primary";

  return (
    <div className="space-y-1">
      {label ? (
        <div className="flex justify-between text-xs text-secondary-foreground">
          <span>{label}</span>
          <span className="tabular-nums font-medium text-foreground">
            {rawPct !== null ? `${rawPct}%` : "N/A"}
          </span>
        </div>
      ) : null}
      <div
        role="progressbar"
        aria-label={label ?? "Progress"}
        aria-valuenow={rawPct !== null ? Math.round(rawPct) : undefined}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className={cn("h-full rounded-full transition-all duration-200", barColor)} style={{ width: `${barPct}%` }} />
      </div>
    </div>
  );
}

/** Escape-to-close + initial focus + focus restore shared by Drawer and dialogs. */
function useModalBehaviour(open: boolean, onClose: () => void, busy = false) {
  const panelRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const focusTarget =
      panel?.querySelector<HTMLElement>("[data-autofocus]") ??
      panel?.querySelector<HTMLElement>("input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled])") ??
      panel?.querySelector<HTMLElement>("button:not([disabled])");
    focusTarget?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previouslyFocused?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return panelRef;
}

export function Drawer({
  open,
  onClose,
  title,
  description,
  children,
  size = "md"
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  size?: "md" | "lg";
}) {
  const panelRef = useModalBehaviour(open, onClose);
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={title}>
      <div className="fixed inset-0 bg-[var(--overlay-backdrop)] transition-opacity duration-150" onClick={onClose} />
      <div
        ref={panelRef}
        className={cn(
          "relative z-10 flex h-full w-full flex-col border-l border-border bg-[var(--elevated)] text-card-foreground shadow-xl",
          size === "lg" ? "max-w-2xl" : "max-w-lg"
        )}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-foreground">{title}</h2>
            {description ? <p className="mt-0.5 text-[13px] text-secondary-foreground">{description}</p> : null}
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close panel" title="Close" className="-mr-2 -mt-1">
            <X aria-hidden="true" />
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto p-6">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = "Confirm",
  danger = false,
  busy = false
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
}) {
  const panelRef = useModalBehaviour(open, onClose, busy);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4" role="alertdialog" aria-modal="true" aria-label={title}>
      <div className="fixed inset-0 bg-[var(--overlay-backdrop)]" onClick={busy ? undefined : onClose} />
      <div ref={panelRef} className="relative z-10 w-full max-w-md rounded-[8px] border border-border bg-[var(--elevated)] p-6 text-card-foreground shadow-lg">
        <h3 className="text-base font-semibold text-foreground">{title}</h3>
        <p className="mt-1.5 text-sm text-secondary-foreground">{description}</p>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy} data-autofocus>Cancel</Button>
          <Button variant={danger ? "danger" : "primary"} onClick={onConfirm} loading={busy}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <div
      aria-hidden="true"
      style={style}
      className={cn("animate-pulse rounded-[6px] bg-[var(--skeleton)] motion-reduce:animate-none", className)}
    />
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon: Icon = Inbox,
  compact = false
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
  /** Lucide icon for the context (e.g. SearchX for "no matching results"). */
  icon?: React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" }>;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-[8px] border border-dashed border-border bg-card px-6 text-center",
        compact ? "py-8" : "py-12"
      )}
    >
      <Icon className="mb-3 h-9 w-9 text-muted-foreground" aria-hidden="true" />
      <h4 className="text-[15px] font-semibold text-foreground">{title}</h4>
      <p className="mt-1 max-w-md text-[13px] text-secondary-foreground">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  title = "Unable to load data",
  message,
  onRetry,
  retrying = false
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-start justify-between gap-4 rounded-[8px] border border-[var(--danger-border)] bg-[var(--danger-bg)] p-4 text-sm text-[var(--danger)]"
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-semibold">{title}</p>
          <p className="mt-0.5 text-[13px] opacity-90">{message}</p>
        </div>
      </div>
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry} loading={retrying}>
          {retrying ? null : <RotateCw aria-hidden="true" />} Retry
        </Button>
      ) : null}
    </div>
  );
}