import { PrismaClient } from '@prisma/client'
import { createHash } from 'crypto'

const db = new PrismaClient()

function hashPassword(password: string): string {
  // Simple PBKDF2-like hash matching the app's crypto.ts
  const crypto = require('crypto')
  const salt = crypto.randomBytes(16)
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512')
  return `pbkdf2$100000$${salt.toString('hex')}$${hash.toString('hex')}`
}

const DEMO_ACCOUNTS = [
  { email: 'you@coterie.app', name: 'Alex Hart', role: 'VERIFIED_USER', handle: 'alexhart' },
  { email: 'superadmin@coterie.app', name: 'Ada Owusu', role: 'SUPER_ADMIN', handle: 'ada' },
  { email: 'admin@coterie.app', name: 'Kwame Admin', role: 'ADMIN', handle: 'kwame_admin' },
  { email: 'finance@coterie.app', name: 'Finance Botchway', role: 'FINANCE', handle: 'finance' },
  { email: 'mod@coterie.app', name: 'Mod Adjei', role: 'MODERATOR', handle: 'mod' },
  { email: 'support@coterie.app', name: 'Support Team', role: 'SUPPORT', handle: 'support' },
  { email: 'agent@coterie.app', name: 'Agent Mensah', role: 'VERIFICATION_AGENT', handle: 'agent' },
  { email: 'sub1@coterie.app', name: 'Liam Bennett', role: 'USER', handle: 'liam_bennett' },
  { email: 'sub2@coterie.app', name: 'Nadia Haddad', role: 'USER', handle: 'nadia_haddad' },
]

async function main() {
  const password = 'demo1234'
  for (const acc of DEMO_ACCOUNTS) {
    const existing = await db.user.findUnique({ where: { email: acc.email } })
    if (existing) {
      console.log(`✓ ${acc.email} already exists`)
      continue
    }
    const passwordHash = hashPassword(password)
    const walletAddress = '0x' + Math.random().toString(16).substring(2).padEnd(40, '0')
    const user = await db.user.create({
      data: {
        email: acc.email,
        name: acc.name,
        handle: acc.handle,
        passwordHash,
        role: acc.role as any,
        status: 'active',
        isOnboarded: acc.role !== 'USER',
        walletAddress,
      },
    })
    await db.account.create({
      data: { userId: user.id, provider: 'credentials', providerAccountId: user.id },
    })
    await db.wallet.create({
      data: { userId: user.id, currency: 'tUSD', balance: 0, lockedBalance: 0 },
    })
    console.log(`✓ Created ${acc.email} (${acc.role})`)
  }
  console.log('Done')
  await db.$disconnect()
}
main().catch(e => { console.error('ERR:', e.message); process.exit(1) })
