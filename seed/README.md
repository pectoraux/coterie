# Coterie — demo seed

`seed/index.ts` is the master demo seed. It is **idempotent**: if any user
already exists it prints a notice and exits without modifying data.

## Running

```bash
npm run db:seed         # via package.json (works with npm or bun)
# or:
bun run seed/index.ts
```

The seed must be run after the database schema has been applied
(`npm run db:push` for SQLite dev, or `npx prisma migrate deploy` for
PostgreSQL production).

## What it creates

- The permission catalog (9 roles × 35 permissions, see
  `src/lib/auth/permissions.ts`).
- `AppConfig` + `RatingConfig` singletons + default `FeatureFlag` rows.
- 16 demo accounts (all use the password `demo1234`):

  | Email                       | Role                | Notes                                      |
  | --------------------------- | ------------------- | ------------------------------------------ |
  | `you@coterie.app`           | `VERIFIED_USER`     | Alex Hart — primary demo user, full data.  |
  | `superadmin@coterie.app`    | `SUPER_ADMIN`       | Full platform control.                     |
  | `admin@coterie.app`         | `ADMIN`             | Manage users, profiles, flags, audit.      |
  | `finance@coterie.app`       | `FINANCE`           | Approve withdrawals, review payouts.        |
  | `mod@coterie.app`           | `MODERATOR`         | Moderate messages, ratings, conduct.        |
  | `support@coterie.app`       | `SUPPORT`           | Help users with partnerships & disputes.    |
  | `agent@coterie.app`         | `VERIFICATION_AGENT`| Conducts in-person verifications.           |
  | `sub1@coterie.app`          | `USER`              | High-rated subscriber (4.8★).               |
  | `sub2@coterie.app`          | `USER`              | Low-rated subscriber (2.5★).                |
  | `suspended@coterie.app`     | `USER`              | Suspended account (sign-in blocked).        |
  | `newbie@coterie.app`        | `USER`              | Brand-new, not onboarded.                   |
  | `amara@coterie.app`         | `VERIFIED_USER`     | Gallery owner, wine collector (4.9★).       |
  | `sofia@coterie.app`         | `VERIFIED_USER`     | Photographer + trail runner.                |
  | `kenji@coterie.app`         | `VERIFIED_USER`     | Architect & coffee obsessive.               |
  | `zara@coterie.app`          | `VERIFIED_USER`     | Fashion stylist, weekend sailor (4.8★).     |
  | `mateo@coterie.app`         | `VERIFIED_USER`     | Founder, tennis at dawn.                    |

- The full Alex Hart demo: discovery profile, applications (incoming +
  outgoing), 3 active partnerships with `MonthlyCycle` + `PaymentSchedule`
  rows, wallet transactions + ledger entries, meetings, swaps, lotteries,
  a conversation with messages, notifications, and audit log entries.

## Disabling demo logins in production

Set `DEMO_ENVIRONMENT=false` in your production environment. The sign-in
screen will hide the one-click demo block and the dev-mode banner — but the
seeded accounts themselves remain valid (delete them or run a fresh DB if
needed).
