# EOS V1.1 — Authentication & Admin-Controlled Employee Onboarding

## 1. Authentication Architecture
Esperance Operating System (EOS) enforces **work email + password authentication only** using Supabase Auth. Public self-registration, Magic Links, passwordless email links, invitation links, OTP, social OAuth, and public password recovery are disabled and removed from the application.

```mermaid
flowchart LR
  Admin["Admin Dashboard"] -->|"1. Create Employee + Temp Password"| SupabaseAdmin["Supabase Admin API + profiles (must_change_password=true)"]
  Admin -.->|"2. Shares Initial Credentials Securely"| Employee["Employee"]
  Employee -->|"3. Email + Password Sign In"| LoginAPI["POST /api/auth/login (Rate-Limited)"]
  LoginAPI -->|"Invalid"| Error["Generic 401 + Rate Limit Counter"]
  LoginAPI -->|"Inactive / Exited"| Disabled["Sign Out + /account-disabled"]
  LoginAPI -->|"must_change_password = true"| ChangePw["/change-password -> POST /api/auth/change-password"]
  ChangePw -->|"Updated"| Dashboard["Authorized Role Dashboard (/dashboard)"]
  LoginAPI -->|"Active & Password Set"| Dashboard
```

## 2. Admin-Only Lifecycle Controls
- **Create Employee**: `UserService.createEmployee` (Admin only) provisions Auth + `profiles` atomically (rolling back Auth user if profile creation fails), generates a 14-character temporary password (displayed once, never stored in plaintext), sets `must_change_password = true`, and logs `user.created_by_admin`.
- **Edit Details & Access**: `UserService.editEmployeeDetails` and `UserService.updateRoleAndTeam` update profile details, roles, teams, and reporting managers with mandatory audit reasons.
- **Reset Password**: `UserService.resetEmployeePassword` sets a fresh temporary password and re-enables `must_change_password = true`.
- **Deactivate & Revoke Sessions**: `UserService.setEmploymentStatus` and `UserService.revokeEmployeeSessions` immediately ban the Auth user, delete active `auth.sessions` rows via `rpc_revoke_user_sessions`, and block all RLS/API access while preserving historical activities, leads, and client attribution.
