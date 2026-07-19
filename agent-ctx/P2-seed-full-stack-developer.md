# P2-seed — Authentication + comprehensive demo seed

**Agent:** full-stack-developer (auth + seed)
**Task ID:** P2-seed
**Scope:** NextAuth v4 configuration, server-side session/permission helpers, NextAuth route handler, comprehensive idempotent demo seed, demo-accounts catalog.

---

## Artifacts

| File | Purpose |
|---|---|
| `src/lib/auth/nextauth.ts` | `authOptions` (NextAuth v4): Credentials + Email + conditional Google/Apple/GitHub providers; minimal inline Prisma adapter (magic-link verify + OAuth account linking); JWT callbacks attaching `userId`/`role`/`status` + `sessionToken`/`remember`/`sessionExpires`; `signIn` event updates `User.lastLoginAt`; `signOut` event revokes the matching `Session` row; `getSession()` server-side wrapper. |
| `src/lib/auth/session.ts` | `getCurrentUser()` / `requireUser()` / `requirePermission(key)` / `requireRole(...roles)` / `requireAdmin()` / `getCurrentUserId()` — throws `AuthError(statusCode, message)` (401 unauth / 403 forbidden). |
| `src/app/api/auth/[...nextauth]/route.ts` | `NextAuth(authOptions)` handler re-exported as `GET` + `POST`. |
| `prisma/seed.ts` | Master idempotent seed (21 users, 11 profiles, applications, 3 partnerships w/ MonthlyCycles + PaymentSchedule, wallet txns + ledger entries, 2 meetings, 2 swaps, 2 lotteries, conversation+messages, notifications, audit logs). Prints summary table. |
| `src/lib/auth/demo-accounts.ts` | `DEMO_ACCOUNTS[]` (16 entries) for the demo login screen; `primary` flag on Alex Hart. |

---

## Key design decisions

1. **CredentialsProvider** creates a `Session` row + `Device` fingerprint directly inside `authorize` (audit/revocation; the JWT is the actual session token). Stashes `sessionToken` + `remember` on the returned user object so the `jwt` callback can persist them.

2. **"Remember me" (90d vs 30d)** — the JWT carries an absolute `sessionExpires` timestamp; the `jwt` callback invalidates the session if `Date.now() > sessionExpires`. Cookie `maxAge` stays at the default 30d (next-auth slides it on each visit); the absolute cap is enforced by `sessionExpires`.

3. **Inline Prisma adapter** — JWT strategy means sessions aren't adapter-managed; the adapter only handles user/account/verification-token lifecycle for Email + OAuth providers. Magic-link tokens are stored with `purpose='magic'`.

4. **OAuth providers** registered conditionally (only when env vars present). Apple requires 5 env vars and `\n` normalization for the private key.

5. **Seed idempotency** — `db.user.count() > 0` skips with a message. To re-seed: `rm db/custom.db* && bun run db:push && bun run prisma/seed.ts`. All 21 demo accounts share the password `demo1234`.

6. **`nodemailer`** installed (required by `next-auth/providers/email` even with a custom `sendVerificationRequest`, because the module imports it at the top level).

---

## Verification (end-to-end HTTP smoke tests)

- `GET /api/auth/providers` → `{credentials, email}` (OAuth correctly absent without env).
- `POST /api/auth/callback/credentials` (Alex / demo1234 / remember=true) → 200 + session cookie set.
- `GET /api/auth/session` → `{"user":{"name":"Alex Hart","email":"you@coterie.app","id":"...","role":"VERIFIED_USER","status":"active"},"expires":"..."}` — `role` + `status` attached.
- Suspended user → 401 `"This account is suspended. Please contact support."`
- Wrong password → 401 `"Invalid email or password."`
- `POST /api/auth/signout` → 200; subsequent session returns `{}`.
- DB after sign-in: matching `Session` row (expires 90d out for remember), `Device` row upserted, `User.lastLoginAt` updated.
- DB after sign-out: matching `Session.revokedAt` set.

---

## Hand-offs / out-of-scope notes

- The `/auth/signin` UI page is NOT created (per task: "we'll create the UI separately"). `pages.signIn = '/auth/signin'` is referenced in `authOptions`.
- Pre-existing API routes (`/api/me`, `/api/discovery`, `/api/wallet`, `/api/transactions`, `/api/verifications`, etc.) still use the OLD `getCurrentUser()` from `@/lib/domain` and reference OLD model names (`db.verification`, `db.transaction`, `Application.status`, `Partnership.pricePaid`, `Meeting.status`). Those routes return 500 until a follow-up task migrates them to the new schema + the new `getCurrentUser()` from `@/lib/auth/session`. Out of scope for P2-seed.
