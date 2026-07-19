# Migration: `0_init`

This is the **baseline migration** for the Coterie PostgreSQL
database. It is generated from `prisma/schema.postgres.prisma` by:

```bash
DATABASE_URL='postgresql://postgres:dev@localhost:5432/coterie?schema=public' \
  npx prisma migrate dev --name init --create-only \
    --schema prisma/schema.postgres.prisma
```

The resulting `migration.sql` is committed to the repository and
applied by `prisma migrate deploy` on first production deploy (and by
the Docker entrypoint on container boot).

## Why no `migration.sql` in this commit?

This repository is developed against SQLite (no Postgres available in
the dev sandbox). The baseline SQL is therefore generated **at deploy
time** — the operator runs the command above against a fresh
Postgres, inspects the SQL, commits it here, and tags a release.

The checklist below documents the procedure so it is repeatable.

## Procedure — first production deploy

1. **Provision the production Postgres** (RDS / Cloud SQL / Crunchy
   Bridge / self-hosted). Note the connection string.

2. **From a clean checkout** (no `prisma/migrations/0_init/migration.sql`
   yet):

   ```bash
   # Use a THROWAWAY Postgres for generation — `migrate dev` will
   # shadow-reset if it detects drift.
   docker run --rm -d --name coterie-pg-init \
     -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=coterie_init \
     -p 5434:5432 postgres:16-alpine

   DATABASE_URL='postgresql://postgres:dev@localhost:5434/coterie_init?schema=public' \
     npx prisma migrate dev --name init \
       --schema prisma/schema.postgres.prisma

   # This writes prisma/migrations/<timestamp>_init/migration.sql
   # + migration_lock.toml (provider=postgresql).

   docker stop coterie-pg-init
   ```

3. **Rename** the generated folder to `0_init` so it sorts first and
   is treated as the baseline:

   ```bash
   mv prisma/migrations/<timestamp>_init prisma/migrations/0_init
   ```

4. **Inspect** `0_init/migration.sql`. It should be purely additive
   (`CREATE TABLE`, `CREATE INDEX`, no `DROP`).

5. **Commit** the file. Tag the release.

6. **Deploy**. The Docker entrypoint runs `prisma migrate deploy
   --schema prisma/schema.postgres.prisma` before starting the Next.js
   server, which applies `0_init` (and any later migrations) to the
   production database.

## Procedure — subsequent schema changes

1. Edit `prisma/schema.prisma` (SQLite) AND `prisma/schema.postgres.prisma`
   (PostgreSQL) — keep them in sync.
2. Run `bun run db:push` to apply to the local SQLite dev DB and
   regenerate the Prisma Client.
3. Generate a Postgres migration against a throwaway DB:

   ```bash
   DATABASE_URL='postgresql://postgres:dev@localhost:5434/coterie_dev?schema=public' \
     npx prisma migrate dev --name <descriptive-name> \
       --create-only \
       --schema prisma/schema.postgres.prisma
   ```

4. Inspect the generated SQL. For indexes on large tables, manually
   rewrite `CREATE INDEX` → `CREATE INDEX CONCURRENTLY` (this requires
   splitting into a separate migration that runs outside a transaction
   — Prisma emits a warning but it's safe to apply during a maintenance
   window).
5. Commit. Deploy. `migrate deploy` applies it.

## Reverting

Prisma migrations are forward-only. To revert:

1. Write a NEW migration that reverses the prior change (`DROP COLUMN`
   is acceptable in a revert because the old application version is
   also being redeployed).
2. Apply via `migrate deploy`.

For emergency rollbacks, restore from the nightly `pg_dump` backup
(see `scripts/restore-db.sh` + `docs/DATABASE.md`).
