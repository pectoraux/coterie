import { PrismaClient } from '@prisma/client'
import { scryptSync, randomBytes } from 'crypto'

const db = new PrismaClient()

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex')
  const derived = scryptSync(password, salt, 64)
  return `scrypt$${salt}$${derived.toString('hex')}`
}

async function main() {
  const password = 'demo1234'
  const passwordHash = hashPassword(password)
  const result = await db.user.updateMany({
    where: { email: { contains: '@coterie.app' } },
    data: { passwordHash },
  })
  console.log(`Updated ${result.count} demo account passwords to scrypt format`)
  await db.$disconnect()
}
main().catch(e => { console.error('ERR:', e.message); process.exit(1) })
