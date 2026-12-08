/** Transfers workspace tabs. Server-safe (no "use client") so the page can validate `?tab=`. */
export const TRANSFER_TABS = [
  { key: "incoming", label: "Incoming" },
  { key: "outgoing", label: "Outgoing" },
  { key: "pending_approval", label: "Pending Approval" },
  { key: "pending_acceptance", label: "Pending Acceptance" },
  { key: "accepted", label: "Completed" },
  { key: "rejected", label: "Rejected" }
] as const;

export type TransferTabKey = (typeof TRANSFER_TABS)[number]["key"];
export const TRANSFER_TAB_KEYS: readonly TransferTabKey[] = TRANSFER_TABS.map((t) => t.key);
