# Coterie

> Exclusive paid partnerships built on trust, authenticity, and proximity.
> A Next.js 16 PWA where verified members form paid subscription
> partnerships, transact in Twin Tokens, and meet in person via
> proximity-verified appointments.

[![Deploy: Vercel](https://img.shields.io/badge/Vercel-ready-black)](https://vercel.com)
[![Deploy: Docker](https://img.shields.io/badge/Docker-ready-blue)](./Dockerfile)
[![Deploy: Cloud Run](https://img.shields.io/badge/Cloud%20Run-ready-blue)](./DEPLOYMENT.md)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-green)](./package.json)

---

## Quick start

```bash
git clone <repo-url> coterie
cd coterie
cp .env.example .env
./scripts/setup-dev.sh        # generates NEXTAUTH_SECRET, pushes schema, seeds, starts dev
```

Open the **Preview Panel** (or `http://localhost:3000` if running locally) and
sign in with the primary demo account:

| Email              | Password   | Role            |
| ------------------ | ---------- | --------------- |
| `you@coterie.app`  | `demo1234` | `VERIFIED_USER` |

For the full list of demo accounts see [`seed/README.md`](./seed/README.md).

> **Production:** set `DEMO_ENVIRONMENT=false` to hide the demo login block
> and the dev-mode banner.

---

## Tech stack

- **Framework:** Next.js 16 (App Router, standalone output)
- **Language:** TypeScript 5 (strict)
- **Database:** Prisma ORM (SQLite for dev, PostgreSQL for prod — same schema)
- **Styling:** Tailwind CSS 4 + shadcn/ui (New York)
- **Auth:** NextAuth.js v4 (credentials + magic-link + Google/Apple/GitHub)
- **Payments:** PaySwitch (with a mock provider for local dev)
- **State:** Zustand (client) + TanStack Query (server)
- **Realtime:** WebSocket / Socket.io (mini-service)

---

## Architecture

Coterie is an event-driven, audited, role-based application:

- 40+ Prisma models, 9 roles, 35 permissions
- Transactional outbox + saga manager (exactly-once, idempotent handlers)
- 7 domain state machines (Application, Partnership, Verification, Meeting,
  Swap, Lottery, MonthlyCycle)
- Subscription engine + rating engine + recommendation engine
- Pluggable payment provider + pluggable storage + pluggable notification channels
- Edge middleware (security headers + CSRF + rate-limit) + API middleware
  (request context, error boundary, audit, problem+json)

Full reference: [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md).

---

## Deployment

One-liner per target (full instructions in [`DEPLOYMENT.md`](./DEPLOYMENT.md)):

| Target                | Command                                                        |
| --------------------- | ------------------------------------------------------------- |
| **Vercel**            | `vercel` + external Postgres (Neon/Supabase)                  |
| **Docker**            | `docker compose up`                                            |
| **Google Cloud Run**  | `gcloud run deploy` + Cloud SQL Postgres                       |
| **Firebase App Hosting** | `firebase deploy --only apphosting` + Cloud SQL            |
| **AWS ECS Fargate**   | Push image to ECR, deploy task def + RDS Postgres              |

---

## Scripts

| Script                       | What it does                                              |
| ---------------------------- | -------------------------------------------------------- |
| `npm run dev`                | Dev server on port 3000 (SQLite).                         |
| `npm run build`              | Production build (standalone output).                     |
| `npm run start`              | Run the standalone production server (`PORT` env).        |
| `npm run lint`               | ESLint.                                                   |
| `npm run db:push`            | Push the SQLite schema (dev).                             |
| `npm run db:push:prod`       | Push the Postgres schema (prod).                          |
| `npm run db:migrate:deploy`  | Apply pending Postgres migrations (prod).                 |
| `npm run db:seed`            | Run the demo seed (idempotent).                           |
| `npm run worker`             | Run only background workers (no HTTP).                    |
| `npm run healthcheck`        | Curl `/api/health` (for Docker / cron).                   |
| `./scripts/setup-dev.sh`     | Clone-and-run: env + secret + schema + seed + dev server. |
| `./scripts/build.sh`         | Production build wrapper.                                 |
| `./scripts/start.sh`         | Production start wrapper (applies migrations first).      |
| `./scripts/migrate.sh`       | Postgres migration deploy (prod).                         |
| `./scripts/healthcheck.sh`   | Liveness probe.                                           |

---

## Project structure

```
coterie/
├── prisma/                 # Prisma schema + migrations
│   ├── schema.prisma           # SQLite (default dev)
│   └── schema.postgres.prisma  # PostgreSQL (production)
├── seed/                   # Demo seed (idempotent)
│   ├── index.ts
│   └── README.md               # demo accounts table
├── migrations/             # Migration docs + helper scripts
├── src/
│   ├── app/                # Next.js App Router (pages + API routes)
│   │   └── api/                # REST endpoints (auth, wallet, admin, ...)
│   ├── components/         # React components (shadcn/ui + views)
│   ├── hooks/              # Client hooks
│   ├── lib/                # Server-side business logic
│   │   ├── auth/               # NextAuth + permissions + demo accounts
│   │   ├── api/                # API middleware + DTOs + validation
│   │   ├── domain-engine/     # Subscription / rating / verification / meeting
│   │   ├── events/             # Outbox + saga + idempotency + handlers
│   │   ├── payment/            # Wallet service + provider abstraction
│   │   ├── notifications/     # Channel adapters
│   │   ├── security/           # Device + fraud
│   │   ├── runtime/            # Graceful shutdown + background worker
│   │   ├── db.ts               # Prisma client singleton
│   │   ├── audit.ts            # Audit log writer
│   │   ├── crypto.ts           # Password hashing + proof signing
│   │   └── ...
│   ├── instrumentation.ts  # Boot hook: shutdown + worker
│   └── middleware.ts       # Edge middleware: security headers + CSRF
├── scripts/                # Bash helpers (dev, build, start, migrate, ...)
├── public/                 # Static assets (logos, icons, manifest)
├── docs/                   # ARCHITECTURE.md + future docs
├── Dockerfile              # Multi-stage production image
├── docker-compose.yml      # Postgres + app (prod-like)
├── docker-compose.dev.yml  # SQLite override (zero-config dev)
├── .dockerignore
├── .env.example            # Every env var the app reads
├── next.config.ts          # output: "standalone"
└── package.json
```

> `download/`, `examples/`, `mini-services/`, `.zscripts/`, and `agent-ctx/`
> are sandbox / scaffolding artefacts and are excluded from the Docker image
> (see `.dockerignore`).

---

## License

Proprietary. All rights reserved. See [`LICENSE`](./LICENSE) (placeholder —
replace with your organisation's licence before public release).
