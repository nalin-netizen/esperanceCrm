"use client";

import * as React from "react";
import { X } from "lucide-react";
import { Button, FormField, Textarea } from "@/components/ui/primitives";

export function ReasonDialog({
  open,
  title,
  description,
  label = "Reason",
  placeholder = "Enter details for the audit log...",
  confirmLabel = "Confirm",
  confirmVariant = "primary",
  required = true,
  minLength = 3,
  initialValue = "",
  busy = false,
  onClose,
  onConfirm
}: {
  open: boolean;
  title: string;
  description: string;
  label?: string;
  placeholder?: string;
  confirmLabel?: string;
  confirmVariant?: "primary" | "danger";
  required?: boolean;
  minLength?: number;
  initialValue?: string;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void | Promise<void>;
}) {
  const [reason, setReason] = React.useState(initialValue);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setReason(initialValue);
      setError(null);
    }
  }, [open, initialValue]);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = reason.trim();
    if (required && trimmed.length < minLength) {
      setError(`Please enter at least ${minLength} characters.`);
      return;
    }
    setError(null);
    await onConfirm(trimmed);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay-backdrop)] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reason-dialog-title"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-[8px] border border-border bg-card p-5 text-card-foreground shadow-lg"
      >
        <div className="flex items-start justify-between gap-2">
          <h3 id="reason-dialog-title" className="text-base font-semibold text-foreground">
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close dialog"
            className="rounded-[6px] p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1.5 text-sm text-secondary-foreground">{description}</p>

        <div className="mt-4">
          <FormField label={label} required={required} error={error ?? undefined}>
            <Textarea
              rows={3}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (error) setError(null);
              }}
              placeholder={placeholder}
              disabled={busy}
              autoFocus
            />
          </FormField>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant={confirmVariant} disabled={busy}>
            {busy ? "Processing..." : confirmLabel}
          </Button>
        </div>
      </form>
    </div>
  );
}
