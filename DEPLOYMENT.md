# Coterie — Deployment Guide

This document covers deploying Coterie to every supported target. The app
ships as a Next.js 16 standalone bundle and is deployment-portable: the same
Docker image runs against SQLite (dev) or PostgreSQL (prod) by changing
`DATABASE_URL` at runtime.

> **See also:** [docs/ENVIRONMENT.md](./docs/ENVIRONMENT.md) for the
> comprehensive env-var reference table. [migrations/README.md](./migrations/README.md)
> for migration backward-compatibility rules.

## Prerequisites

- **Node.js** 20+ (Node 22 LTS recommended)
- **npm** (or **bun** — both work; this guide uses npm for portability)
- **Docker** 24+ (only if deploying via Docker / Cloud Run / ECS)
- A **PostgreSQL 14+** instance for production (Neon / Supabase / RDS /
  Cloud SQL / self-hosted)

---

## Environment variables

Copy [`.env.example`](./.env.example) to `.env` and fill in the values.
For environment-specific templates see [`.env.development`](./.env.development),
[`.env.test`](./.env.test), [`.env.staging.example`](./.env.staging.example),
and [`.env.production.example`](./.env.production.example).

**Required for production:**

| Variable                    | Purpose                                              |
| --------------------------- | --------------------------------------------------- |
| `DATABASE_URL`              | PostgreSQL connection string (must use `postgresql://`). |
| `NEXTAUTH_SECRET`           | JWT signing secret. Generate: `openssl rand -hex 32`. |
| `NEXTAUTH_URL`              | Public URL (e.g. `https://app.coterie.com`).        |
| `PAYSWAP_API_KEY`           | PaySwap API key (live).                              |
| `PAYSWAP_API_SECRET`        | PaySwap request-signing HMAC secret. Required for prod. |
| `PAYSWAP_WEBHOOK_SECRET`    | PaySwap webhook signing secret.                     |
| `STORAGE_PROVIDER`          | `s3` / `gcs` / `firebase` (not `local` in prod).    |
| `MEETING_PROOF_SECRET`      | Meeting proof HMAC secret.                          |
| `DEMO_ENVIRONMENT`          | Set to `false`.                                      |
| `EMAIL_FROM` / `SMTP_HOST`  | For magic-link email (if EmailProvider enabled).    |

See [docs/ENVIRONMENT.md](./docs/ENVIRONMENT.md) for the complete list with
defaults, examples, and per-category tables.

---

## Vercel

Vercel is the simplest target — no Docker needed.

1. **Database:** provision Postgres on Vercel Postgres, Neon, or Supabase.
   Copy the connection string (use the pooled URL for the app; use the
   direct URL for `prisma migrate deploy`).
2. **Install + link the Vercel CLI:**
   ```bash
   npm i -g vercel
   vercel link
   ```
3. **Set environment variables** in the Vercel project settings (or via the
   CLI). The full list lives in [`.env.production.example`](./.env.production.example)
   — at minimum set:
   ```
   DATABASE_URL             postgresql://...  (pooled)
   NEXTAUTH_SECRET          openssl rand -hex 32
   NEXTAUTH_URL             https://your-app.vercel.app
   DEMO_ENVIRONMENT         false
   PAYMENT_PROVIDER         payswap
   PAYSWAP_API_URL          https://api.payswap.io
   PAYSWAP_API_KEY          (from PaySwap)
   PAYSWAP_API_SECRET       openssl rand -hex 32
   PAYSWAP_WEBHOOK_SECRET   openssl rand -hex 32
   STORAGE_PROVIDER         s3
   S3_BUCKET                coterie-production-media
   S3_REGION                us-east-1
   S3_ACCESS_KEY_ID         (or use IAM role via Vercel OIDC)
   S3_SECRET_ACCESS_KEY     (or use IAM role via Vercel OIDC)
   MEETING_PROOF_SECRET     openssl rand -hex 32
   LOG_LEVEL                info
   NODE_ENV                 production
   ```
   Mark all the `*_SECRET` / `*_KEY` / `*_PASSWORD` vars as **Secret** type
   in the Vercel dashboard.

4. **Build command:** `npm run build` (already configured in `package.json`).
   Vercel detects `output: "standalone"` automatically and serves the
   standalone bundle.

5. **Migrations:** run once per release from your machine:
   ```bash
   vercel env pull .env.production.local
   npx prisma migrate deploy --schema prisma/schema.postgres.prisma
   ```
   (NEVER run `prisma migrate dev` against the production database.)

6. **Seed (first deploy only):**
   ```bash
   vercel env pull .env.production.local
   npm run db:seed
   ```

7. **Deploy:**
   ```bash
   vercel --prod
   ```

8. **Verify:** `curl https://your-app.vercel.app/api/health` → `{"status":"ok"}`.

> **Workers:** Vercel functions run on Edge / Node 20 runtimes. The
> instrumentation hook (`src/instrumentation.ts`) starts the background
> outbox dispatcher on every serverless instance — for high-throughput
> workloads, move the worker to a separate container (see [Workers](#workers)
> below) and set `WORKER_MODE=true` on it.

---

## Firebase App Hosting

1. **Create `apphosting.yaml`** in the repo root:
   ```yaml
   # apphosting.yaml
   runConfig:
     minInstances: 1
     maxInstances: 10
     cpu: 1
     memoryMiB: 1024
   env:
     - variable: DATABASE_URL
       secret: database-url
     - variable: NEXTAUTH_SECRET
       secret: nextauth-secret
     - variable: NEXTAUTH_URL
       value: https://your-app.web.app
     - variable: DEMO_ENVIRONMENT
       value: 'false'
     - variable: NODE_ENV
       value: production
     - variable: PAYMENT_PROVIDER
       value: payswap
     - variable: PAYSWAP_API_URL
       value: https://api.payswap.io
     - variable: PAYSWAP_API_KEY
       secret: payswap-api-key
     - variable: PAYSWAP_API_SECRET
       secret: payswap-api-secret
     - variable: PAYSWAP_WEBHOOK_SECRET
       secret: payswap-webhook-secret
     - variable: STORAGE_PROVIDER
       value: firebase
     - variable: FIREBASE_STORAGE_BUCKET
       value: your-project.appspot.com
     - variable: FIREBASE_PROJECT_ID
       value: your-project
     - variable: MEETING_PROOF_SECRET
       secret: meeting-proof-secret
     - variable: LOG_LEVEL
       value: info
   ```
   Create the referenced secrets with `firebase apphosting:secrets:set <name>`.

2. **Backend configuration:** in `firebase.json` (or via the console) point
   the build at `npm run build` and the start command at
   `node .next/standalone/server.js` (the Next.js standalone bundle).

3. **Provision Cloud SQL for Postgres:**
   ```bash
   gcloud sql instances create coterie-db \
     --database-version=POSTGRES_16 \
     --cpu=2 --memory=4Gi --region=us-central1
   gcloud sql databases create coterie --instance=coterie-db
   gcloud sql users create coterie --instance=coterie-db --password=<strong-password>
   ```
   Connect via the Firebase console (Service → Cloud SQL connection) and
   store the connection string in Secret Manager under `database-url`.

4. **Deploy:**
   ```bash
   firebase init apphosting
   firebase apphosting:backends:create --project $PROJECT_ID
   firebase deploy --only apphosting
   ```

5. **Migrations (one-time per release):** run from a Cloud Shell with the
   Cloud SQL Proxy:
   ```bash
   ./cloud-sql-proxy $PROJECT_ID:us-central1:coterie-db
   PGPASSWORD=<password> psql -h 127.0.0.1 -U coterie coterie -c "..."  # if needed
   DATABASE_URL=postgresql://coterie:<password>@127.0.0.1:5432/coterie \
     npx prisma migrate deploy --schema prisma/schema.postgres.prisma
   ```

6. **Verify:** `curl https://your-app.web.app/api/health` → `{"status":"ok"}`.

---

## Docker (VPS / self-hosted)

`docker compose up` brings up a complete stack (Postgres + app) with
sensible defaults.

```bash
# 1. Clone + configure
git clone https://github.com/your-org/coterie.git
cd coterie
cp .env.production.example .env
# Edit .env — set DATABASE_URL (or use the included Postgres service),
# NEXTAUTH_SECRET, NEXTAUTH_URL, PAYSWAP_API_KEY, PAYSWAP_API_SECRET,
# PAYSWAP_WEBHOOK_SECRET, STORAGE_PROVIDER + storage credentials,
# MEETING_PROOF_SECRET, DEMO_ENVIRONMENT=false.

# 2. Generate fresh secrets and write them into .env
sed -i "s|REPLACE_WITH_openssl_rand_hex_32|$(openssl rand -hex 32)|g" .env

# 3. Bring up the stack
docker compose up -d --build

# 4. Apply migrations (the Dockerfile CMD also runs this on first boot —
#    this step is redundant but harmless)
docker compose exec app npx prisma migrate deploy --schema prisma/schema.postgres.prisma

# 5. Seed (first run only)
docker compose exec app npm run db:seed

# 6. Verify
curl -s http://localhost:3000/api/health
# → {"status":"ok","uptime":...,"timestamp":"..."}
```

**Health check:** the container's `HEALTHCHECK` hits `/api/health`. The
compose file also defines a healthcheck on the `app` service (with a 30s
start period to give the Next.js server time to boot).

**Dev override (SQLite, zero-config):**
```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up
```

### Reverse proxy (Caddy / nginx)

The app listens on port 3000. Terminate TLS at the edge with a reverse proxy.

**Caddy** (recommended — automatic HTTPS via Let's Encrypt):
```caddyfile
# /etc/caddy/Caddyfile
app.coterie.com {
    reverse_proxy localhost:3000

    # Webhook endpoint — disable buffering so PaySwap gets a fast 200.
    @webhook path /api/webhooks/payswap
    handle @webhook {
        reverse_proxy localhost:3000 {
            flush_interval -1
        }
    }
}
```

**nginx:**
```nginx
# /etc/nginx/sites-available/coterie.conf
server {
    listen 443 ssl http2;
    server_name app.coterie.com;

    ssl_certificate     /etc/letsencrypt/live/app.coterie.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/app.coterie.com/privkey.pem;

    client_max_body_size 25m;  # media upload limit

    location / {
        proxy_pass         http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Real-IP         $remote_addr;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_set_header   Upgrade           $http_upgrade;
        proxy_set_header   Connection        "upgrade";
        proxy_read_timeout 60s;
    }

    # Webhook endpoint — no buffering.
    location = /api/webhooks/payswap {
        proxy_pass         http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_buffering    off;
    }
}

server {
    listen 80;
    server_name app.coterie.com;
    return 301 https://$host$request_uri;
}
```

### Updating

```bash
git pull
docker compose build app
docker compose up -d
docker compose exec app npx prisma migrate deploy --schema prisma/schema.postgres.prisma
```

---

## Google Cloud Run

```bash
# 1. Build + push the image to Artifact Registry:
gcloud artifacts repositories create coterie \
  --repository-format=docker --location=us-central1

gcloud builds submit \
  --tag us-central1-docker.pkg.dev/$PROJECT_ID/coterie/app:latest

# 2. Provision Cloud SQL Postgres:
gcloud sql instances create coterie-db \
  --database-version=POSTGRES_16 \
  --cpu=2 --memory=4Gi --region=us-central1

gcloud sql databases create coterie --instance=coterie-db
gcloud sql users create coterie --instance=coterie-db --password=<strong-password>

# 3. Deploy to Cloud Run:
gcloud run deploy coterie \
  --image us-central1-docker.pkg.dev/$PROJECT_ID/coterie/app:latest \
  --region us-central1 \
  --port 3000 \
  --min-instances 1 \
  --max-instances 10 \
  --cpu 1 --memory 1Gi \
  --add-cloudsql-instances $PROJECT_ID:us-central1:coterie-db \
  --set-env-vars "DATABASE_URL=postgresql+socket://coterie:<password>@/cloudsql/$PROJECT_ID:us-central1:coterie-db/coterie?schema=public" \
  --set-env-vars "NODE_ENV=production" \
  --set-env-vars "NEXTAUTH_URL=https://app.coterie.com" \
  --set-env-vars "DEMO_ENVIRONMENT=false" \
  --set-env-vars "PAYMENT_PROVIDER=payswap" \
  --set-env-vars "PAYSWAP_API_URL=https://api.payswap.io" \
  --set-env-vars "LOG_LEVEL=info" \
  --set-secrets "NEXTAUTH_SECRET=nextauth-secret:latest" \
  --set-secrets "PAYSWAP_API_KEY=payswap-key:latest" \
  --set-secrets "PAYSWAP_API_SECRET=payswap-api-secret:latest" \
  --set-secrets "PAYSWAP_WEBHOOK_SECRET=payswap-webhook:latest" \
  --set-secrets "MEETING_PROOF_SECRET=meeting-proof-secret:latest"

# 4. Migrations (run from a Cloud Shell with the same Cloud SQL connection):
DATABASE_URL=postgresql://coterie:<password>@127.0.0.1:5432/coterie \
  ./cloud-sql-proxy $PROJECT_ID:us-central1:coterie-db &
npx prisma migrate deploy --schema prisma/schema.postgres.prisma

# 5. Seed (first deploy only):
DATABASE_URL=postgresql://coterie:<password>@127.0.0.1:5432/coterie \
  npm run db:seed
```

> Cloud Run routes `/api/health` and `/api/readiness` automatically — set
> `--add-cloudsql-instances` (above) so the DB connection works. Use
> `/api/health` for the liveness probe and `/api/readiness` for the
> traffic-routing probe.

For the worker, deploy the same image a second time with
`WORKER_MODE=true` and `--no-traffic` (no public URL):

```bash
gcloud run deploy coterie-worker \
  --image us-central1-docker.pkg.dev/$PROJECT_ID/coterie/app:latest \
  --region us-central1 \
  --no-traffic \
  --min-instances 1 --max-instances 5 \
  --set-env-vars "WORKER_MODE=true" \
  --set-env-vars "QUEUE_PROVIDER=memory" \
  ... (same DB / secret config as above)
```

---

## AWS ECS Fargate

1. **Build + push to ECR:**
   ```bash
   aws ecr create-repository --repository-name coterie
   docker build -t coterie .
   docker tag coterie:latest $ACCOUNT.dkr.ecr.$REGION.amazonaws.com/coterie:latest
   docker push $ACCOUNT.dkr.ecr.$REGION.amazonaws.com/coterie:latest
   ```

2. **Provision RDS Postgres** (`db.r6g.large` minimum for prod):
   ```bash
   aws rds create-db-instance \
     --db-instance-identifier coterie-prod \
     --db-instance-class db.r6g.large \
     --engine postgres --master-username coterie \
     --master-user-password <strong-password> \
     --allocated-storage 100
   ```

3. **Secrets in Secrets Manager:** `NEXTAUTH_SECRET`, `PAYSWAP_API_KEY`,
   `PAYSWAP_API_SECRET`, `PAYSWAP_WEBHOOK_SECRET`, `MEETING_PROOF_SECRET`,
   DB credentials.

4. **Task definition** (sketch):
   ```json
   {
     "family": "coterie",
     "networkMode": "awsvpc",
     "requiresCompatibilities": ["FARGATE"],
     "cpu": "1024", "memory": "2048",
     "containerDefinitions": [{
       "name": "app",
       "image": "$ACCOUNT.dkr.ecr.$REGION.amazonaws.com/coterie:latest",
       "portMappings": [{ "containerPort": 3000 }],
       "environment": [
         { "name": "NODE_ENV", "value": "production" },
         { "name": "PORT", "value": "3000" },
         { "name": "HOSTNAME", "value": "0.0.0.0" },
         { "name": "DEMO_ENVIRONMENT", "value": "false" },
         { "name": "PAYMENT_PROVIDER", "value": "payswap" },
         { "name": "PAYSWAP_API_URL", "value": "https://api.payswap.io" },
         { "name": "PAYSWAP_ENVIRONMENT", "value": "production" },
         { "name": "STORAGE_PROVIDER", "value": "s3" },
         { "name": "S3_BUCKET", "value": "coterie-production-media" },
         { "name": "S3_REGION", "value": "us-east-1" },
         { "name": "LOG_LEVEL", "value": "info" },
         { "name": "NEXTAUTH_URL", "value": "https://app.coterie.com" }
       ],
       "secrets": [
         { "name": "DATABASE_URL", "valueFrom": "arn:aws:secretsmanager:$REGION:$ACCOUNT:secret:coterie/db-url" },
         { "name": "NEXTAUTH_SECRET", "valueFrom": "arn:...:coterie/nextauth-secret" },
         { "name": "PAYSWAP_API_KEY", "valueFrom": "arn:...:coterie/payswap-key" },
         { "name": "PAYSWAP_API_SECRET", "valueFrom": "arn:...:coterie/payswap-api-secret" },
         { "name": "PAYSWAP_WEBHOOK_SECRET", "valueFrom": "arn:...:coterie/payswap-webhook" },
         { "name": "MEETING_PROOF_SECRET", "valueFrom": "arn:...:coterie/meeting-proof-secret" }
       ],
       "healthCheck": {
         "command": ["CMD-SHELL", "curl -fsS http://127.0.0.1:3000/api/health || exit 1"],
         "interval": 30, "timeout": 5, "retries": 3
       },
       "logConfiguration": { "logDriver": "awslogs", "options": { "awslogs-group": "/ecs/coterie" } }
     }]
   }
   ```
   For the worker, deploy the same task definition with `WORKER_MODE=true`
   added to `environment` and no `portMappings`.

5. **ALB** routes traffic to the ECS service, with health check on
   `/api/health` and a separate target group health check on
   `/api/readiness`.

6. **Autoscaling:** CPU > 70% → scale out (max 10).

7. **Migrations:** run as a one-off ECS task (same image, command
   `npx prisma migrate deploy --schema prisma/schema.postgres.prisma`),
   or via a CodeBuild job triggered on every release.

---

## Database migration process

- **Development (SQLite):** `npm run db:push` (in-place, no history).
- **Production (PostgreSQL):** `npm run db:migrate:deploy` (or
  `./scripts/migrate.sh`). This applies pending migrations from
  `prisma/migrations/` and exits non-zero on failure.

**NEVER** run `prisma migrate dev` in production — it can prompt
interactively and may reset data.

**Seed** (idempotent, safe to re-run): `npm run db:seed`.

```bash
# Dev: push the SQLite schema in-place
npm run db:push

# Prod: apply pending migrations
npm run db:migrate:deploy

# Prod: idempotent seed (skips if demo users already exist)
npm run db:seed
```

See [`migrations/README.md`](./migrations/README.md) for backward-compatibility
rules and index review guidance.

---

## Storage configuration

| Provider  | Env vars to set                                                                    |
| --------- | --------------------------------------------------------------------------------- |
| `local`   | (none) — files written to `./storage/` (dev only, not for production)             |
| `s3`      | `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (+ `S3_ENDPOINT` for MinIO / R2, `S3_PUBLIC_BASE_URL` for CDN) |
| `gcs`     | `GCS_BUCKET`, `GCS_PROJECT_ID` (+ `GCS_CREDENTIALS_JSON` or `GOOGLE_APPLICATION_CREDENTIALS`) |
| `firebase`| `FIREBASE_STORAGE_BUCKET`, `FIREBASE_PROJECT_ID` (+ `FIREBASE_CREDENTIALS_JSON` or `GOOGLE_APPLICATION_CREDENTIALS`) |

Use IAM roles / Workload Identity in production instead of static keys
where possible.

---

## Workers

By default the background outbox dispatcher + scheduled jobs run **in
process** inside the web container (started by `src/instrumentation.ts`).
This is fine for low-to-medium traffic.

For scale, run a **separate worker container** using the same Docker image
with `WORKER_MODE=true`. The worker:

- Does not serve HTTP traffic.
- Drains the outbox on a fixed cadence (configurable via `WORKER_TICK_MS`).
- Is safe to run multiple replicas (handlers are idempotent via `eventId`).

In `docker-compose.yml` an example `worker` service is included (commented
out). For Kubernetes / ECS, deploy the same image as a Deployment / Service
with the `WORKER_MODE=true` env var.

For a real production queue (Redis / SQS / Cloud Tasks), set
`QUEUE_PROVIDER` and `REDIS_URL` (or `SQS_QUEUE_URL` + AWS creds). The
app falls back to in-process workers when `REDIS_URL` is empty.

| `QUEUE_PROVIDER` | Required env                          | Notes                                       |
| ----------------- | ------------------------------------- | ------------------------------------------- |
| `memory`          | (none)                                | Default — in-process, no durability.         |
| `redis`           | `REDIS_URL`                           | BullMQ. Recommended for prod.                |
| `sqs`             | `SQS_QUEUE_URL` (+ `AWS_REGION`/creds)| AWS-native. Use IAM role on ECS/EKS.         |
| `cloudtasks`      | (project-configured)                  | GCP-native. Use Workload Identity.           |

---

## Health checks

| Endpoint          | Purpose                    | Status codes              |
| ----------------- | ------------------------- | ------------------------- |
| `/api/health`     | Liveness — process up     | `200` (ok) / `500`        |
| `/api/readiness`  | Readiness — DB reachable  | `200` (ready) / `503`     |

- Use `/api/health` for container restart decisions (Docker `HEALTHCHECK`,
  Kubernetes liveness probe).
- Use `/api/readiness` for traffic routing (ALB, Kubernetes readiness
  probe, Cloud Run) — so traffic is not sent to a pod whose DB connection
  is broken.

```bash
# Quick local check
npm run healthcheck        # bash scripts/healthcheck.sh → curls /api/health

# Docker / Compose
docker compose exec app curl -fsS http://127.0.0.1:3000/api/health
```

---

## Rollback strategy

1. **Application:** redeploy the previous Docker image tag
   (`docker compose up -d --build coterie:previous` or rollback the Cloud
   Run / ECS revision).
2. **Database:** migrations MUST be backward-compatible (see
   [`migrations/README.md`](./migrations/README.md)). Never write a
   migration that the previous application version cannot tolerate.
3. **Schema changes that can't be backward-compatible:** split across two
   releases — release N adds the new column / table; release N+1 (after
   successful rollout) drops the old one.

---

## Security checklist

Before going live:

- [ ] `NEXTAUTH_SECRET` set to a fresh `openssl rand -hex 32` value,
      stored in Secrets Manager / Vercel env (not in git).
- [ ] `NEXTAUTH_URL` matches the public hostname (HTTPS).
- [ ] `DEMO_ENVIRONMENT=false` in production.
- [ ] `PAYSWAP_API_SECRET` set — production PaySwap requests are HMAC-signed.
- [ ] `PAYSWAP_WEBHOOK_SECRET` set — webhook handler verifies signatures.
- [ ] `MEETING_PROOF_SECRET` set — meeting proofs are cryptographically signed.
- [ ] HTTPS terminated at the edge (Vercel does this automatically; for
      Docker / Cloud Run use a load balancer with TLS — see
      [Reverse proxy](#reverse-proxy-caddy--nginx)).
- [ ] `STORAGE_PROVIDER` is not `local` in production.
- [ ] Database user has least-privilege (no `DROP DATABASE`).
- [ ] `LOG_LEVEL=info` (not `debug`) in production — `debug` leaks PII.
- [ ] Rate-limit on auth endpoints (already enforced by edge middleware).
- [ ] CSRF protection (already enforced — same-origin Origin check on
      mutating `/api/*` requests).
- [ ] Secrets rotated at least every 90 days.
- [ ] `SENTRY_DSN` set for error monitoring.
- [ ] Database backups automated (RDS automated backups / Cloud SQL
      automated backups / `pg_basebackup` cron for self-hosted).
