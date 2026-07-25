import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()

async function main() {
  const PERMISSIONS = [
    'application.create','application.review','application.cancel',
    'partnership.view','partnership.terminate','partnership.renew',
    'wallet.deposit','wallet.withdraw','wallet.withdraw.approve','wallet.view.others','paymentintent.view',
    'meeting.verify','meeting.view',
    'verification.request','verification.appointment.schedule','verification.appointment.complete','verification.result.issue',
    'rating.submit','rating.view',
    'swap.create','swap.review',
    'lottery.create','lottery.buy','lottery.draw',
    'message.send','message.report','message.moderate',
    'admin.users.manage','admin.profiles.manage','admin.config.edit','admin.featureflags.manage','admin.audit.view','admin.finance.manage','admin.verification.assign','admin.identity.manage','admin.risk.view','admin.merchant.manage','merchant.manage',
    'discovery.view',
  ]

  for (const key of PERMISSIONS) {
    await db.permission.upsert({ where: { key }, create: { key, description: key }, update: { description: key } })
  }
  const perms = await db.permission.findMany()
  console.log('Created', perms.length, 'permissions')

  for (const p of perms) {
    await db.rolePermission.upsert({ where: { roleId_permissionId: { roleId: 'SUPER_ADMIN', permissionId: p.id } }, create: { roleId: 'SUPER_ADMIN', permissionId: p.id }, update: {} })
    await db.rolePermission.upsert({ where: { roleId_permissionId: { roleId: 'ADMIN', permissionId: p.id } }, create: { roleId: 'ADMIN', permissionId: p.id }, update: {} })
  }
  console.log('Granted all to SUPER_ADMIN and ADMIN')
  await db.$disconnect()
}
main().catch(e => { console.error('ERR:', e.message); process.exit(1) })
