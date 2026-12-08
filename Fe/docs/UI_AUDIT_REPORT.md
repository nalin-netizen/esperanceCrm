# EOS Global UI Standardization — Implementation Report (2026-12-07)

Scope: `Fe/` (Next.js 15 App Router) and the paginated services in `ba/`.
This report separates **implemented and verified** work from **not done / proposed** work.

## 1. Inventory

- **Routes discovered:** 45 (`next build` output): 5 auth pages, 23 dashboard pages, 16 API route handlers, `/`.
- **Shared component layer that already existed:** tokens in `globals.css` (light + dark, WCAG-checked), `primitives.tsx` (Button, Input, Badge, Card, Drawer, ConfirmDialog, EmptyState, ErrorState, Skeleton), `semantic-badges.tsx` (Status, Temperature, Priority, Tag, KPI badges), `DataTable` (TanStack), `Pagination`, `TableRowActions`, `SearchInput`, `FilterBar`, a full skeleton library, and a `loading.tsx` for every dashboard route.

The system was already mostly in place. The problems came from a few root causes and from pages that bypassed the shared pieces.

## 2. Root causes found and fixed

| # | Finding | Effect | Fix |
|---|---|---|---|
| 1 | `html { font-size: 14px }` in `globals.css` | Every rem-based size rendered at 87.5%: body text 12.25px, badges and tags **10.5px**, 36px buttons at 31.5px, action targets at 31.5px | Root is back to the 16px default and body text is 14px. Measured in the browser: table body 14px, table headings 13px, badges 12px with 26px height, cell padding 16px |
| 2 | `DataTable` had its own Previous/Next-only pager | List pages had no page numbers, first/last buttons, rows-per-page selector or record range | `DataTable` now always renders the shared `Pagination` |
| 3 | List pages hardcoded `PAGE_SIZE = 50` (and 20 in two places) | Rows-per-page could not change; the default was not 25 | All 9 paginated pages read `psize` (`ipsize` and `qpsize` for secondary lists). Values are limited to 10/25/50/100, default 25 |
| 4 | Paginated queries ordered by a single non-unique column | Records could repeat or go missing between pages | Added an `id` tiebreaker (`client_id` for the attribution view) to all 11 paginated queries in 8 services |
| 5 | Activities tabs (Today, Upcoming, Overdue) filtered only the current page in the browser | A visual-only filter: counts and pages were wrong | Filtering is now server-side through `ActivityService.listActivities({ view })` and stored in the URL. "Today" uses IST day boundaries |
| 6 | `DataTable` in server mode sorted only the current page when a heading was clicked | Misleading order | Server tables sort only on columns the database supports, through the URL (`server.sort`; wired for Leads and Clients). `aria-sort` and direction icons were added |
| 7 | Row "More" menu and the tag `+N` popover were absolutely positioned inside `overflow-x-auto` | Clipped on the last rows | New `useAnchoredPopover` hook positions them against the viewport and flips upward when there is no room below |

## 3. Components created or refined

- **New** `components/tables/table.tsx`: one set of table primitives (`TableContainer`, `Table`, `TableHeader`, `TableHead`, `TableRow`, `TableCell`). It sets 44px headings, 56px rows, 16px cell padding, and shared hover and selected states.
- **New** `components/ui/button-link.tsx`: a link styled as a button. It replaces **55** `<Link><Button>` / `<a><Button>` nestings, which were invalid HTML and created two tab stops per control.
- **New** `components/ui/use-anchored-popover.ts`.
- `primitives.tsx`:
  - Added a `buttonClass()` helper.
  - Button sizes: compact 36px, standard 40px; icon buttons 36px with 18px icons. Icons inside buttons are sized automatically (16px, or 18px for icon and large buttons).
  - Added `tabButtonClass()`, which replaces 9 hand-written tab strips.
  - Drawer and ConfirmDialog now get initial focus, return focus on close, close with Escape, and have a 36px close button. ConfirmDialog shows a loading state and blocks duplicate submits.
  - `EmptyState` accepts an `icon` and a `compact` option. `ErrorState` has a retry icon and a loading state.
- `DataTable`:
  - Built on the table primitives, the shared `SearchInput` (debounced, with clear and Escape) and the shared `Pagination`.
  - Default page size is 25.
  - Columns menu closes on outside click and Escape; it is hidden when no column can be hidden.
  - Checkboxes are 16px.
  - Small client-side tables (10 rows or fewer) show no footer.
- `Pagination`: 36px controls and a "Rows per page" label.
- Skeletons: `TableSkeleton` now matches the real table (44px heading band, 56px rows, badge-sized pills, action cells, pagination footer) and shows at most 10 rows. Added `PaginationSkeleton` and `FilterBarSkeleton`.
- `TagList`: stays on one line and uses a `+N` overflow chip, so rows don't grow taller.

## 4. Consistency sweeps

- **Colour tokens:** 138 uses of the legacy `--eos-*` alias variables in 18 files were replaced with semantic tokens. The alias block was removed from `globals.css`. Shadows now use `--shadow-xs` and `--shadow-sm`.
- **Small text:** 59 uses of 9–11px text in 24 files were raised to 12px. Two deliberate exceptions remain: the ⌘K hint and the 24px avatar initials. The notification count bubble was resized to 18px.
- **Small icons:** 12px icons were raised to 14px; icons inside buttons are now sized by the Button component.
- **Icon meanings:**
  - Restore → `RotateCcw` everywhere (was `ArchiveRestore` in 6 files).
  - Clear filters → `FilterX` (it used `RotateCcw`, which clashed with Restore).
  - Manage tags → `Tags`.
  - Create tag → `Plus`.
  - Reject → `X`.
  - Accept / Verify → `Check`.
- **Raw tables converted to shared primitives or `DataTable`:** Audit Logs, Employees directory (now `DataTable` with server search and pagination plus `TableRowActions`), Performance leaderboard, Daily Updates history, and the two import preview tables.

## 5. Verification (what was actually run)

| Check | Result |
|---|---|
| `tsc --noEmit` (Fe and ba) | Pass |
| `eslint src` (Fe) | Pass, 0 warnings |
| `vitest` Fe | 8/8 pass |
| `vitest` ba | 60/60 pass (includes `tests/paged_workspaces.test.ts`) |
| `next build` | Pass, 45 routes |
| Browser: shared components on a temporary preview route with sample data (removed afterwards) | Checked sizes, page navigation, rows-per-page 25→10, row menu on the last row, light and dark mode, 375px mobile (no page-level horizontal overflow), and skeleton dimensions |

**Not verified:** authenticated pages with real data, the 7 role dashboards, CRUD persistence, and the E2E and accessibility suites (`scripts/e2e-audit.mjs`, axe). The local environment has no Supabase configuration (`/api/health` reports `supabaseConfigured: false`), so every dashboard route redirects to login. These need a run against a configured environment.

### Page-wise matrix

| Route | Table / list | Pagination | Skeleton | Notes |
|---|---|---|---|---|
| /leads | DataTable | Shared, psize, server sort | TablePage | Board view unchanged apart from tokens and text size |
| /clients | DataTable | Shared, psize, server sort | TablePage | |
| /deals, /proposals | DataTable | Shared, psize | Kanban / TablePage | |
| /hr (candidates, interviews) | DataTable ×2 | Shared, psize / ipsize | Kanban | |
| /onboarding queue | DataTable | Shared, qpsize | Wizard | |
| /employees | **Converted** to DataTable | Shared, psize | TablePage | |
| /activities | Card list | Shared, psize | TablePage | Tabs now filter on the server |
| /audit-logs | **Converted** to table primitives | Shared, psize | TablePage | |
| /performance, /daily-updates, /uploads | **Converted** to table primitives | Not paginated (bounded lists) | Report / Form / Import | |
| /transfers | Card list | Shared, psize | Tabs + list + pagination | Tabs (`?tab=`) filter on the server via `TransferService.listTransfersPage` |
| /meetings | Card list | Shared, psize | Tabs + list + pagination | New status tabs (`?status=`) filter on the server via `MeetingService.listMeetingsPage` |
| /notifications | Card list | Shared, psize | Tabs + list + pagination | New All / Unread tabs (`?filter=unread`) via `NotificationService.listForActorPage` |
| Detail pages (lead, client, employee) | Tabs unified | n/a | Detail / Profile | |
| /dashboard (7 roles), /reports, /settings, /teams | Token and size sweep only | n/a | Dashboard / Report / Settings | |

## 6. Not done / proposed (not implemented)

1. **Leads Kanban card selects** and the **Admin Controls** tables (users, tags, catalogue) still use their own markup. They were included in the token and size sweeps but not moved onto the table primitives.
2. **Total counts** use `count: "exact"` on every list. For very large tables, consider `estimated` counts or keyset pagination.
3. **Drawer focus trap:** focus now moves into the panel and returns on close, but Tab is not yet confined inside the panel. Using the existing `@radix-ui/react-dialog` dependency would give a full trap.
4. A full authenticated browser pass, the E2E and axe runs, and before/after screenshots for each route need a Supabase-configured environment.

## 7. Follow-up: Transfers, Meetings, Notifications pagination

- **Services (`ba`)**: `TransferService.listTransfersPage({ view })`, `MeetingService.listMeetingsPage({ status })` and `NotificationService.listForActorPage({ unreadOnly })` return `{ items, total, page, pageSize, totalPages }`. They use exact counts, `.range()` and an `id` tiebreaker. The old unpaged methods remain for the dashboards, which use them.
- **Pages (`Fe`)**: the tab and filter state is in the URL and validated on the server. Changing a tab resets the page. Each page has the shared `Pagination` (default 25 rows) and an updated `loading.tsx`.
- **Local shim fix**: `local-dev-store.ts` range filters (`lt/lte/gt/gte`) matched NULL values. They now exclude them, as Postgres does. The new Activities "Overdue" test found this.
- **Tests**: `ba/tests/paged_workspaces.test.ts` checks that paged totals match the unpaged lists, that every page combined has no duplicate ids, the status, unread and view filters, and the Activities upcoming/overdue filters.

## 8. Environment notes

- `next.config.ts` now respects `NEXT_DIST_DIR`, defaulting to `.next`. A second `next dev` must not share `.next` with a running one: during this audit that corrupted the running :3000 server's cache. **Restart that dev server.**
- `.claude/launch.json` has an `eos-fe-verify` entry (port 3002, `.next-verify`) for isolated verification.
