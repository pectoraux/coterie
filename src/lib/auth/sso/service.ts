import { db } from '@/lib/db'
import { sha256 } from '@/lib/crypto'

export async function getSSOConnection(tenantId: string) {
  return db.sSOConnection.findFirst({ where: { tenantId, active: true } })
}

export async function createSSOConnection(data: { tenantId: string; provider: string; name: string; ssoUrl: string; entityId?: string; certificate?: string; clientId?: string; clientSecret?: string; metadataUrl?: string }) {
  return db.sSOConnection.create({ data: { ...data, active: true } })
}

export async function initiateSSO(tenantId: string) {
  const conn = await getSSOConnection(tenantId)
  if (!conn) throw new Error('No SSO connection configured')
  // In production: redirect to SAML IdP or OIDC provider
  return { provider: conn.provider, ssoUrl: conn.ssoUrl, redirectUrl: conn.ssoUrl }
}

export async function handleSSOCallback(provider: string, params: Record<string, string>) {
  // In production: verify SAML response / OIDC code, extract user attributes, JIT provision
  // For now: return a stub indicating the integration point
  return { provider, attributes: params, provisioned: false, message: 'SSO callback handler — implement SAML/OIDC verification' }
}

export async function provisionUser(tenantId: string, userData: { email: string; name: string; role?: string }) {
  // JIT (Just-In-Time) provisioning
  let user = await db.user.findUnique({ where: { email: userData.email } })
  if (!user) {
    user = await db.user.create({
      data: {
        email: userData.email,
        name: userData.name,
        handle: userData.email.split('@')[0].replace(/[^a-z0-9]/gi, '').toLowerCase(),
        role: 'USER',
        isOnboarded: false,
      },
    })
  }
  // Ensure tenant membership
  const tenantMember = await db.tenantMember.findUnique({ where: { tenantId_userId: { tenantId, userId: user.id } } })
  if (!tenantMember) {
    await db.tenantMember.create({ data: { tenantId, userId: user.id, role: userData.role || 'member' } })
  }
  return user
}

export async function checkDeviceCompliance(userId: string, deviceId: string) {
  const record = await db.deviceCompliance.findUnique({ where: { userId_deviceId: { userId, deviceId } } })
  if (!record) return { compliant: false, checks: {} }
  return { compliant: record.compliant, checks: JSON.parse(record.checks) }
}

export async function recordDeviceCompliance(userId: string, deviceId: string, checks: Record<string, boolean>) {
  const compliant = Object.values(checks).every(Boolean)
  return db.deviceCompliance.upsert({
    where: { userId_deviceId: { userId, deviceId } },
    create: { userId, deviceId, compliant, checks: JSON.stringify(checks) },
    update: { compliant, checks: JSON.stringify(checks), lastChecked: new Date() },
  })
}
