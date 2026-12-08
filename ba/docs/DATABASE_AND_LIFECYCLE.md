# EOS V1.1 — Database Schema, ER Diagram, Lifecycle & KPI Specification

## 1. Entity-Relationship Overview
```mermaid
erDiagram
  TEAMS ||--o{ PROFILES : contains
  PROFILES ||--o{ LEADS : generates_and_handles
  LEADS ||--o| CLIENTS : converts_to_one
  CLIENTS ||--o{ CLIENT_REQUIREMENTS : captures
  LEADS ||--o{ CLIENT_TRANSFERS : tracks
  CLIENT_TRANSFERS ||--o{ LEAD_ASSIGNMENTS : records
  LEADS ||--o{ ACTIVITIES : logs
  LEADS ||--o{ MEETINGS : schedules
  CLIENTS ||--o{ DEALS : opens
  DEALS ||--o{ PROPOSALS : versions
  DEALS ||--o{ CLIENT_SERVICES : confirms
  DEALS ||--o{ CLIENT_TERMS : accepts
  PROFILES ||--o{ DAILY_UPDATES : submits
  PROFILES ||--o{ KPI_SNAPSHOTS : aggregates
  JOB_OPENINGS ||--o{ CANDIDATES : receives
  CANDIDATES ||--o{ INTERVIEWS : attends
  PROFILES ||--o| EMPLOYEE_PRIVATE : isolates_hr
  PROFILES ||--o{ EMPLOYEE_DOCUMENTS : stores
```

## 2. Canonical Ownership & Lifecycle State Machine
- **Canonical Source**: `leads.current_handler_id` and `leads.team_id` are canonical; `trg_leads_sync_client_ownership` atomically synchronizes `clients.current_handler_id` and `clients.team_id`.
- **Immutable Source Attribution**: `original_generator_id` on `leads` and `clients` is protected by `trg_leads_protect_generator` and `trg_clients_protect_generator`.
- **Client Lifecycle**:
  1. Lead Created / Imported (`cold` / `warm` / `hot`, `interested -> hot`)
  2. SDR Initial Onboarding (`clients.status = 'prospect'`, `onboarding_status = 'not_started'`)
  3. Transfer State Machine: `pending_approval` -> `pending_acceptance` -> `accepted` (atomic `rpc_accept_client_transfer` with `FOR UPDATE` lock), or `rejected` / `cancelled` (ownership unchanged). Partial unique indexes enforce at most one active pending transfer per lead/client.
  4. Commercial Pipeline: `meeting_completed` -> `proposal_sent` -> `negotiation` -> `won` | `lost` (Lost requires `lost_reason`).
  5. Final Onboarding: Triggered only on `won` deal against the **existing** client (`rpc_activate_client_onboarding` sets `clients.status = 'active'`, `onboarding_status = 'awaiting_handover'`).
  6. Delivery Handover: Operations acknowledges handover -> `onboarding_status = 'completed'`.

## 3. Excel Import & KPI Calculation Rules
- **Mode A (`lead_import`)** inserts into `leads` only and **never** creates `activities` or increments call counts.
- **Mode B (`activity_import`)** resolves leads via `lead_code` / normalized email / normalized phone, computes SHA-256 `duplicate_fingerprint` (or `external_activity_ref`), and commits valid rows idempotently.
- **Monthly Pacing Formula**:
  $$\text{expected\_to\_date} = \text{monthly\_target} \times \frac{\text{elapsed\_working\_days}}{\text{total\_working\_days}}$$
  Red and Green thresholds scale by the same ratio.
- **SDR Daily Call RAG**: Red `< 35`, Yellow `35–49`, Green `>= 50`.
- **Daily Reporting (IST)**: 6:00 PM reminder, 7:00 PM deadline, 9:00 PM manager alert, 11:00 PM KPI snapshot.
