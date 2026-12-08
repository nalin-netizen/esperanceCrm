/** Client directory tabs (shared by the server page and the client view). */
export const CLIENT_VIEWS = [
  { key: "all", label: "All Clients" },
  { key: "prospect", label: "Prospective" },
  { key: "under_handling", label: "Under Handling" },
  { key: "awaiting_onboarding", label: "Awaiting Onboarding" },
  { key: "active", label: "Active" },
  { key: "inactive", label: "Inactive" },
  { key: "archived", label: "Archived" }
] as const;

export type ClientViewKey = (typeof CLIENT_VIEWS)[number]["key"];
export const CLIENT_VIEW_KEYS: readonly ClientViewKey[] = CLIENT_VIEWS.map((v) => v.key);
