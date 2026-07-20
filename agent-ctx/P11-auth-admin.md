# P11 — Authentication UI & Admin Portal

## Task
Build the sign-in page, AuthGuard, AdminView, six required admin API routes
(plus three read-only admin GETs to back the Applications/Partnerships/Meetings
tabs), wire admin into the existing app shell (role-gated), and wrap the root
`/` route in `SessionProvider` + `AuthGuard`.

## Artifacts

### Authentication UI
- `src/app/auth/signin/page.tsx` — server component shell; emerald gradient
  full-screen background, server-rendered `devMode` flag
  (`process.env.NODE_ENV === 'development'`).
- `src/components/auth/signin-form.tsx` — client form (`'use client'`):
  - Password mode (email + password + Remember me + Sign in) →
    `signIn('credentials', { redirect:false })` then `router.push('/')`.
  - Magic-link mode (email-only) → `signIn('email', { redirect:false })`
    with "Check your email" state.
  - OAuth buttons (Google / Apple / GitHub) →
    `signIn(provider, { callbackUrl:'/' })`; renders always, can fail
    gracefully.
  - "Forgot password?" → no-op alert.
  - Footer: "By signing in you agree to Coterie's Terms & Privacy. All
    sessions are audited."
  - Demo Login block (dev only): groups `DEMO_ACCOUNTS` by role category
    (Admins / Staff & Agents / Users), shows role badge + description,
    reveals `demo1234` password, highlights the primary account (Alex Hart
    with gold border + "primary" badge), and one-click "Sign in as" auto-
    fills email+password and submits the form via `formRef.requestSubmit()`.
- `src/components/providers.tsx` — `'use client'` SessionProvider wrapper.
- `src/components/auth-guard.tsx` — `'use client'` AuthGuard:
  - `useSession()`; if status !== 'authenticated' and not on a public path
    (`/auth/signin`), render a full-screen skeleton and (via effect) call
    `router.replace('/auth/signin')`.
  - Public paths bypass the guard entirely.
  - `DemoModeBanner` exported as a sibling: in dev, when session is
    unauthenticated, shows a fixed bottom banner with "Open Demo Login"
    button linking to `/auth/signin`. Rendered conditionally in `page.tsx`.

### Admin View
- `src/components/views/admin-view.tsx` (~1100 LOC, `'use client'`):
  - Calls `/api/admin/overview` on mount; if 403 → renders
    "You don't have access to the admin portal." with a rose icon.
  - 10 tabs (shadcn `Tabs`): Overview / Users / Applications / Partnerships /
    Wallets / Verifications / Meetings / Lotteries / Config / Audit Log.
  - **Overview**: 6 KPI cards (total users, active partnerships, 30d volume,
    pending withdrawals, pending verifications, open applications) + recent
    audit log feed (last 20, with role-coloured activity icons).
  - **Users**: search + role filter + status filter, table of users with
    inline role Select (PATCH `change-role`) + Suspend/Reactivate button
    (PATCH `suspend` / `reactivate`); busy state per row; toast feedback.
  - **Applications**: read-only table of all platform applications with
    state badges.
  - **Partnerships**: read-only table of all partnerships with state badges.
  - **Wallets**: pending-withdrawals approval queue (Approve/Reject buttons
    wired to PATCH `/api/admin/withdrawals`) + all-wallets table.
  - **Verifications**: pending verification requests + agent-assignment
    Select (PATCH `/api/admin/verifications`).
  - **Meetings**: read-only table with proof hash, distance, duration,
    fraud-flag badge.
  - **Lotteries**: grid of all lotteries; open ones get a gold "Draw winner
    now" button (POST `/api/admin/lotteries`); completed ones show the
    winner; drawing state shows a drawing badge.
  - **Config**: full AppConfig editor (limits, fee split with live sum
    badge, blockchain select) + Feature Flags list with Switch toggles
    (PATCH `/api/admin/feature-flags`).
  - **Audit Log**: filter by actor / action / entity + paginated table
    (action, entity, actor, IP, outcome, time).
  - Skeletons everywhere while loading; toast notifications for actions;
    refreshKey-aware (auto-refetches on `bumpRefresh`).

### Admin API routes (all `export const dynamic = 'force-dynamic'`)
Required:
- `src/app/api/admin/overview/route.ts` — GET; `requirePermission('admin.audit.view')`;
  returns 6 KPI counts + 20 most recent audit logs.
- `src/app/api/admin/users/route.ts` — GET (paginated, filters q/role/status)
  + PATCH (`suspend` / `reactivate` / `change-role`); requires
  `admin.users.manage`; emits `UserSuspended` / `UserReactivated` /
  `RoleChanged` outbox events inside the tx + auditLog; guards self-modify.
- `src/app/api/admin/withdrawals/route.ts` — GET (pending withdrawals with
  `reserved` / `validated` status) + PATCH (`approve` / `reject`); requires
  `wallet.withdraw.approve`; on approve → finalize (debit locked, ledger
  entry, mark PaymentIntent `finalized`, emit `WithdrawalCompleted`); on
  reject → rollback (move locked → free, ledger `refund`, mark
  PaymentIntent `rolled_back`).
- `src/app/api/admin/verifications/route.ts` — GET (pending requests + agent
  list) + PATCH (assign agent); requires `admin.verification.assign`.
- `src/app/api/admin/lotteries/route.ts` — POST (`draw`); requires
  `lottery.draw`; weighted-random winner pick (by ticket quantity), marks
  lottery `completed`, creates winner's Partnership via direct row +
  `subscriptionEngine.createFirstCycle`, emits `LotteryCompleted`.
- `src/app/api/admin/audit/route.ts` — GET (paginated, filters
  actor/action/entity/from/to); requires `admin.audit.view`.
- `src/app/api/admin/feature-flags/route.ts` — GET (list) + PATCH (toggle);
  requires `admin.featureflags.manage`; emits `ConfigUpdated`.

Additional read-only GETs to back the Applications/Partnerships/Meetings/
Wallets tabs (all `requirePermission('admin.audit.view')`):
- `src/app/api/admin/applications/route.ts`
- `src/app/api/admin/partnerships/route.ts`
- `src/app/api/admin/meetings/route.ts`
- `src/app/api/admin/wallets/route.ts`

### Wiring
- `src/lib/store.ts` — added `'admin'` to the `ViewId` union.
- `src/app/api/me/route.ts` — added `role` and `status` to the `me`
  response (additive change; the route was already migrated to
  `requireUser()` from `@/lib/auth/session` by a sibling agent).
- `src/components/app-shell.tsx` — added `'admin'` group + ShieldCheck
  nav item, role-gated via `ADMIN_ROLES = ['ADMIN','SUPER_ADMIN',
  'FINANCE','MODERATOR','SUPPORT']`; exported `AppShellUser` interface
  with optional `role?: Role`; sidebar filters NAV by current user role
  (admin group is hidden for non-admin roles).
- `src/app/page.tsx` — wraps the entire app in `<Providers>` (SessionProvider)
  + `<AuthGuard>`; inner `<App />` fetches `/api/me` only when
  `status === 'authenticated'`, passes `role` to `<AppShell>`; renders
  `<AdminView />` when `view === 'admin'`; renders `<DemoModeBanner />`
  in dev mode when unauthenticated.

## Conventions followed
- `'use client'` on every interactive component.
- shadcn/ui (Card, Tabs, Table, Badge, Button, Select, Input, Label,
  Switch, Skeleton, Checkbox, Avatar) + lucide-react icons.
- Emerald/gold theme; no indigo/blue primary accents.
- `eventBus.append(tx, ...)` inside `db.$transaction` for every state
  change; `auditLog({ ..., tx })` joined to the same transaction.
- `requirePermission` / `requireAdmin` from `@/lib/auth/session`; `AuthError`
  mapped to the correct HTTP status code in every catch.
- Skeletons during async loads; sonner toast for every action; refreshKey-
  aware (auto-refetch after admin mutations via `bumpRefresh`).

## Lint / TypeScript
- `bun run lint` → 0 errors (project-wide).
- `npx tsc --noEmit` → 0 errors in any P11-touched file.
- Two lint rules fixed during integration:
  - `react-hooks/set-state-in-effect` in `auth-guard.tsx` (removed the
    `redirecting` state — the skeleton is shown whenever `status !==
    'authenticated'`, and the redirect happens via `router.replace()` in
    the effect without any `setState`).
  - `react-hooks/set-state-in-effect` in `admin-view.tsx` (removed the
    `setLoading(true)` / `setForbidden(false)` calls inside the effect —
    the initial `useState(true)` covers first load, matching the
    partnerships-view / settings-view convention).
- Two TypeScript errors fixed during integration:
  - `VerificationRequest` has no `agent` relation (only `agentId`) →
    fetch agents separately and resolve via a `Map` in the verifications
    GET route.
  - Operator precedence: `(await r.json().catch(() => ({})).error)` was
    binding `.error` to the Promise; restructured with an explicit
    `const err = await r.json().catch(() => ({}))` then `err.error`.

## Dev server
- `dev.log` shows clean recompiles; `/auth/signin` returns 200; no
  runtime errors in any P11-touched module.
- NextAuth warnings (`NEXTAUTH_URL`, `NO_SECRET`) are dev-only env-var
  warnings; not blocking.
