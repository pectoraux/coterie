# Database Architecture & Hardening

## Overview

Coterie uses Prisma ORM with a dual-schema strategy:
- **Development**: SQLite (`prisma/schema.prisma`) — zero-config, file-based
- **Production**: PostgreSQL (`prisma/schema.postgres.prisma`) — ACID, scalable, PITR-capable

Both schemas are kept in sync. The `provider` line is the only difference.

## Schema Stats

| Metric | Count |
|--------|-------|
| Models | 55+ |
| Indexes (`@@index`) | 52+ |
| Unique constraints | 34+ |
| Foreign keys | 64+ |
| Cascade rules | 22+ |

## Connection Pooling

### Prisma Built-in
Prisma manages a connection pool internally. Configure via the `DATABASE_URL`:
```
postgresql://user:pass@host:5432/coterie?schema=public&connection_limit=10&pool_timeout=10
```

| Parameter | Default | Production | Notes |
|-----------|---------|------------|-------|
| `connection_limit` | `num_cpus * 2 + 1` | 10-20 | Depends on DB max connections |
| `pool_timeout` | 10s | 10s | How long to wait for a connection |
| `schema` | `public` | `public` | PostgreSQL schema |

### PgBouncer (Serverless)
For serverless deployments (Vercel, Cloud Run), use PgBouncer in transaction mode:
```ini
[databases]
coterie = host=... port=5432 dbname=coterie

[pgbouncer]
pool_mode = transaction
max_client_conn = 1000
default_pool_size = 25
```

Set `DATABASE_URL` to the PgBouncer endpoint + `?pgbouncer=true&connection_limit=1`.

## Index Strategy

All foreign keys are indexed. Composite indexes on common query patterns:
- `Partnership(holderId, active)` — user's active subscriptions
- `Partnership(ownerId, active)` — profile owner's active partners
- `Application(profileId, state)` — pending applications for a profile
- `Application(applicantId)` — user's outgoing applications
- `MonthlyCycle(partnershipId, cycleNumber)` — unique per partnership
- `MonthlyCycle(state, periodEnd)` — scheduled cycles due soon
- `WalletTransaction(userId, createdAt)` — transaction history
- `OutboxEvent(state, createdAt)` — pending events to dispatch
- `AuditLog(entityType, entityId)` — entity audit trail
- `AuditLog(actorId, createdAt)` — user activity

## Migration Process

### Development
```bash
npm run db:push          # syncs schema to SQLite (dev)
npm run db:reset         # reset + reseed (destructive)
```

### Production (NEVER use `migrate dev` in prod)
```bash
# 1. Generate migration from schema changes
npx prisma migrate dev --name <descriptive_name> --create-only --schema prisma/schema.postgres.prisma

# 2. Review the generated SQL in prisma/migrations/

# 3. Deploy to production
npm run db:migrate:deploy    # runs `prisma migrate deploy`

# 4. Verify
npx prisma migrate status --schema prisma/schema.postgres.prisma
```

### Migration Safety Rules
1. **Never** drop a column in the same migration that adds its replacement — add first, deploy, backfill, then drop in a later migration
2. **Never** add a `NOT NULL` column without a default — add as nullable first, backfill, then set NOT NULL
3. **Always** test migrations on a staging copy of production data
4. **Always** backup before migrating (see Backup Strategy below)

### Rollback Procedure
```bash
# Prisma doesn't auto-rollback. Manual procedure:
# 1. Restore from backup (see scripts/restore-db.sh)
# 2. Or write a reverse migration:
npx prisma migrate resolve --rolled-back <migration_name>
```

## Backup Strategy

### PostgreSQL
- **Full backup**: daily at 02:00 UTC via `scripts/backup-db.sh`
- **WAL archiving**: continuous (for PITR)
- **Retention**: 30 days of full backups + 7 days of WAL
- **Storage**: S3 with lifecycle to Glacier after 30 days

### SQLite (dev)
- **Backup**: `scripts/backup-db.sh` uses `sqlite3 .backup`
- **Retention**: 7 days

### Point-in-Time Recovery (PITR)
PostgreSQL WAL archiving enables recovery to any point in time:
```bash
# Configure in postgresql.conf:
archive_mode = on
archive_command = 'aws s3 cp %p s3://coterie-wal/%f'

# Restore to a specific time:
pg_basebackup -D /var/lib/postgresql/recovery
# Create recovery.signal + recovery.conf with:
# restore_command = 'aws s3 cp s3://coterie-wal/%f %p'
# recovery_target_time = '2026-07-19 15:30:00'
```

### RTO/RPO Targets
| Scenario | RTO | RPO |
|----------|-----|-----|
| Database failure | 1 hour | 1 hour (PITR) |
| Redis failure | 15 min | 0 (ephemeral) |
| Storage failure | 4 hours | 24 hours |
| Region failure | 4 hours | 1 hour |

## Backup Scripts

### `scripts/backup-db.sh`
```bash
#!/usr/bin/env bash
set -euo pipefail
TIMESTAMP=$(date -u +%Y%m%dT%H%M%SZ)
BACKUP_DIR="./backups"
mkdir -p "$BACKUP_DIR"

if [[ "$DATABASE_URL" == postgresql://* ]]; then
  FILE="$BACKUP_DIR/coterie-$TIMESTAMP.sql.gz"
  pg_dump "$DATABASE_URL" | gzip > "$FILE"
elif [[ "$DATABASE_URL" == file:* ]]; then
  FILE="$BACKUP_DIR/coterie-$TIMESTAMP.db"
  sqlite3 "${DATABASE_URL#file:}" ".backup '$FILE'"
  gzip "$FILE"
  FILE="$FILE.gz"
fi

# Upload to S3 if configured
if [[ -n "${BACKUP_S3_BUCKET:-}" ]]; then
  aws s3 cp "$FILE" "s3://$BACKUP_S3_BUCKET/$(basename "$FILE")"
fi

# Retain last 30 days
find "$BACKUP_DIR" -name "coterie-*.gz" -mtime +30 -delete
echo "Backup complete: $FILE"
```

### `scripts/restore-db.sh`
```bash
#!/usr/bin/env bash
set -euo pipefail
BACKUP_FILE="${1:-latest}"
BACKUP_DIR="./backups"

if [[ "$BACKUP_FILE" == "latest" ]]; then
  BACKUP_FILE=$(ls -t "$BACKUP_DIR"/coterie-*.gz | head -1)
else
  BACKUP_FILE="$BACKUP_DIR/coterie-$BACKUP_FILE.sql.gz"
fi

echo "Restoring from: $BACKUP_FILE"
if [[ "$DATABASE_URL" == postgresql://* ]]; then
  gunzip -c "$BACKUP_FILE" | psql "$DATABASE_URL"
elif [[ "$DATABASE_URL" == file:* ]]; then
  gunzip -c "$BACKUP_FILE" > "${DATABASE_URL#file:}"
fi
echo "Restore complete"
```

## Read Replicas

For read-heavy workloads (discovery, search, analytics), configure a read replica:
```prisma
// In a future prisma/schema.prisma:
// datasource readReplica { provider = "postgresql"; url = env("DATABASE_REPLICA_URL") }
```

Prisma doesn't natively support read replicas, but you can:
1. Create a second PrismaClient instance pointing to the replica
2. Route read queries to the replica, writes to primary
3. Or use PgBouncer's `pool_mode = transaction` with read/write splitting

## Partitioning (Future)

For tables that will grow large:
- `WalletTransaction` — partition by `createdAt` (monthly)
- `AuditLog` — partition by `createdAt` (monthly)
- `Message` — partition by `createdAt` (monthly)
- `LedgerEntry` — partition by `createdAt` (monthly)

PostgreSQL native partitioning (`PARTITION BY RANGE`) — add when tables exceed 10M rows.
