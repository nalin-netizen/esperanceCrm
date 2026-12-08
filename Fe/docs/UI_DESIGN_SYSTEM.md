# Esperance Operating System (EOS V1.1) — UI Design System & Route Map

## 1. Brand Identity & Global Light / Dark Theme (`Fe/src/app/globals.css`)
- **Theme Infrastructure**: Centralized `next-themes` root provider ([`theme-provider.tsx`](file:///D:/Esperance/Fe/src/components/providers/theme-provider.tsx)), configuration constants ([`theme.ts`](file:///D:/Esperance/Fe/src/config/theme.ts), `storageKey="eos-theme"`, `defaultTheme="light"`), and accessible toggle ([`theme-toggle.tsx`](file:///D:/Esperance/Fe/src/components/shared/theme-toggle.tsx)) in both the authenticated header and auth screens.
- **Logo Assets**: Original [`esperance-logo.webp`](file:///D:/Esperance/Fe/public/esperance-logo.webp) (`164×32` horizontal wordmark) rendered inside a neutral backing surface ([`esperance-logo.tsx`](file:///D:/Esperance/Fe/src/components/shared/esperance-logo.tsx)) so it remains crisp and un-inverted in both themes.
- **Light Mode Palette (`:root`)**: Background `#F7F9F6`, Card/Sidebar/Header `#FFFFFF`, Foreground `#18212F`, Primary `#477A19` (`#386313` hover, `#8BC53F` brand mark), Accent `#E8F2DD` / `#386313`, Muted `#F1F5EE` / `#64748B`, Border `#E2E7E0`.
- **Dark Mode Palette (`.dark`)**: Background `#101411`, Sidebar `#151A16`, Card/Header `#191E1A`, Elevated/Popover `#222923`, Foreground `#F1F5F0`, Primary `#A9D779` (`#14200E` foreground, `#B9E38D` hover), Accent `#29382A` / `#B5DF91`, Muted `#202621` / `#A4ADA5`, Border `#303A31`.
- **Semantic Statuses**: Light (`#15803D` / `#92400E` / `#B91C1C` / `#1D4ED8`) and Dark (`#86EFAC` / `#FCD34D` / `#FCA5A5` / `#93C5FD`) backed by `--success-*`, `--warning-*`, `--danger-*`, `--info-*`, `--chart-1..5`, `--table-hover`, `--table-selected`, `--overlay-backdrop`, and `--skeleton`.
- **Typography & Spacing**: `Inter`, `tabular-nums` for statistics/INR, 4px grid, 6–10px radiuses, subtle 1px borders, WCAG 2.2 AA contrast & reduced-motion support.

## 2. Shell Layout (`Fe/src/components/layout/app-shell.tsx`)
- **Sidebar**: `232px` expanded / `64px` collapsed (persisted in `localStorage`), semantic `bg-sidebar`, expandable navigation groups (`Workspace`, `Sales & CRM`, `Performance`, `People & HR`, `Administration`), semantic `bg-accent` / `text-accent-foreground` selected state.
- **Top Header**: `56px` height (`bg-header`) with breadcrumbs, `Ctrl+K`/`Cmd+K` global command search (records + pages + recent searches), notification badge, persistent `ThemeToggle`, and user avatar profile menu.

## 3. Route Inventory
- **Auth & Access**: `/login` (full-screen Esperance branded email+password sign-in), `/change-password` (mandatory first-login password update), `/session-expired`, `/access-denied`, `/account-disabled`
- **Workspace**: `/dashboard` (7 tailored views), `/notifications`
- **Sales & CRM**: `/leads`, `/leads/[id]`, `/clients`, `/clients/register`, `/clients/[id]`, `/transfers`, `/activities`, `/meetings`, `/deals`, `/proposals`, `/onboarding`, `/uploads`
- **Performance**: `/daily-updates`, `/performance`, `/reports`
- **People & HR**: `/employees`, `/employees/[id]`, `/hr`, `/teams`
- **Administration**: `/audit-logs`, `/settings`
