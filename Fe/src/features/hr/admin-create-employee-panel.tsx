"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { Copy, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/primitives";
import { ButtonLink } from "@/components/ui/button-link";

const AdminCreateEmployeeDrawer = dynamic(
  () => import("./admin-create-employee-drawer").then((m) => m.AdminCreateEmployeeDrawer),
  { ssr: false }
);

export function AdminCreateEmployeePanel({
  teams,
  managers,
  departments,
  designations
}: {
  teams: Array<{ id: string; name: string }>;
  managers: Array<{ id: string; full_name: string }>;
  departments: Array<{ id: string; name: string }>;
  designations: Array<{ id: string; name: string }>;
}) {
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [createdCredentials, setCreatedCredentials] = React.useState<{
    email: string;
    temporaryPassword: string;
    fullName: string;
  } | null>(null);

  const copyCredentials = async () => {
    if (!createdCredentials) return;
    try {
      await navigator.clipboard.writeText(
        `Esperance OS Login\nEmail: ${createdCredentials.email}\nTemporary Password: ${createdCredentials.temporaryPassword}\nNote: You will be required to change this password on first login.`
      );
      toast.success("Credentials copied to clipboard.");
    } catch {
      toast.error("Unable to copy to clipboard.");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-border bg-card px-4 py-3 text-xs">
        <div>
          <p className="font-semibold text-foreground">Admin-Controlled Employee Onboarding</p>
          <p className="text-secondary-foreground">
            Only administrators can create accounts, assign roles, reset passwords, and manage access.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ButtonLink href="/hr/onboarding" variant="outline" size="sm">
            Full Onboarding Wizard
          </ButtonLink>
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <UserPlus className="h-3.5 w-3.5" /> Create Employee Account
          </Button>
        </div>
      </div>

      {createdCredentials ? (
        <div className="rounded-[8px] border border-[var(--success-border)] bg-[var(--success-bg)] p-4 text-xs text-foreground">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-[var(--success)]">
              Initial Credentials for {createdCredentials.fullName} (Displayed Once)
            </p>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={copyCredentials}>
                <Copy className="h-3.5 w-3.5" /> Copy Credentials
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setCreatedCredentials(null)}>
                Dismiss
              </Button>
            </div>
          </div>
          <p className="mt-2"><strong>Work Email:</strong> <span className="font-mono">{createdCredentials.email}</span></p>
          <p className="mt-1"><strong>Temporary Password:</strong> <span className="font-mono font-semibold">{createdCredentials.temporaryPassword}</span></p>
          <p className="mt-1.5 text-xs text-muted-foreground">
            Share securely with the employee. They will be required to change this temporary password on first login, and it cannot be viewed again after dismissing.
          </p>
        </div>
      ) : null}

      {drawerOpen ? (
        <AdminCreateEmployeeDrawer
          open={drawerOpen}
          teams={teams}
          managers={managers}
          departments={departments}
          designations={designations}
          onClose={() => setDrawerOpen(false)}
          onCreated={setCreatedCredentials}
        />
      ) : null}
    </div>
  );
}
