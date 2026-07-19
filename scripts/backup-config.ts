/**
 * Exports policies, feature flags, app config, and audit log summaries to JSON.
 * Run: bun run scripts/backup-config.ts
 */
import { db } from '../src/lib/db'
import { writeFileSync, mkdirSync } from 'fs'

async function main() {
  mkdirSync('./backups', { recursive: true })
  const ts = new Date().toISOString().replace(/[:.]/g, '-')

  const [policies, flags, config, auditCount] = await Promise.all([
    db.policy.findMany({ include: { overrides: true } }),
    db.featureFlag.findMany({ include: { rollouts: true, audiences: true, schedules: true } }),
    db.appConfig.findUnique({ where: { id: 'singleton' } }),
    db.auditLog.count(),
  ])

  const export_ = {
    exportedAt: new Date().toISOString(),
    policies,
    featureFlags: flags,
    appConfig: config,
    auditLogCount: auditCount,
  }

  const file = `./backups/config-${ts}.json`
  writeFileSync(file, JSON.stringify(export_, null, 2))
  console.log(`Config backup: ${file} (${policies.length} policies, ${flags.length} flags, ${auditCount} audit logs)`)

  await db.$disconnect()
}

main().catch((e) => { console.error(e); process.exit(1) })
