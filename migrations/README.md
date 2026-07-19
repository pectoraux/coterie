# Coterie — database migrations

## Location

Prisma migrations live in **`prisma/migrations/`** (the Prisma convention).
This `migrations/` directory at the repository root holds supplementary
migration helper scripts and documentation — it does **not** contain the
Prisma migration history itself.

Prisma does not support a configurable migrations directory location
(`--schema` selects the schema file, but migrations are always written to
`<schema-dir>/migrations/`). Both `prisma/schema.prisma` (SQLite, dev) and
`prisma/schema.postgres.prisma` (PostgreSQL, prod) therefore share the same
`prisma/migrations/` directory.

## Workflow

### Development (SQLite)

Use `prisma db push` — fast iteration, no migration history. The schema is
applied in place; data is preserved where possible.

```bash
npm run db:push        # uses prisma/schema.prisma (SQLite)
```

If you need a migration baseline (e.g. to test `migrate deploy`), switch to
the Postgres schema locally with a throwaway Postgres instance:

```bash
DATABASE_URL=postgresql://user:pass@localhost:5432/coterie \
  npx prisma migrate dev --name <change-name> --schema prisma/schema.postgres.prisma
```

### Production (PostgreSQL)

**Never** run `prisma migrate dev` in production. Use `migrate deploy`:

```bash
npx prisma migrate deploy --schema prisma/schema.postgres.prisma
```

This applies any pending migrations from `prisma/migrations/` and exits
non-zero on failure — perfect for CI/CD pipelines and the Docker
entrypoint (which runs `prisma migrate deploy` before starting the server).

## Backward compatibility

Every migration MUST be backward-compatible with the previous application
version. This enables zero-downtime rollouts:

1. Apply migration (additive: new column, new table, new index `CONCURRENTLY`).
2. Deploy new application version.
3. (Later) Run a cleanup migration to drop deprecated columns / tables.

Avoid destructive changes (`DROP COLUMN`, `DROP TABLE`, `RENAME`) in a
single step — split them across two releases.

## Index review

The schema defines `@@index` directives on hot query paths (audit logs by
`entityType+entityId`, outbox by `state+createdAt`, partnerships by
`subscriberId+status`, etc.). Before going live, run
`EXPLAIN ANALYZE` against your slowest queries against a production-sized
Postgres dataset and add any missing composite indexes via a new migration.

## Connection pooling

For production Postgres:

- Set `DATABASE_URL` with `?connection_limit=10&pool_timeout=10`.
- Front Postgres with **PgBouncer** in transaction-pooling mode and append
  `&pgbouncer=true&connect_timeout=15` to the URL.
- The Prisma Client in this app is a singleton (see `src/lib/db.ts`) so
  every web worker reuses one client with its own connection pool.
