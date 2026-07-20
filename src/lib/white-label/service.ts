import { db } from '@/lib/db'

export async function getConfig(tenantId: string) {
  return db.whiteLabelConfig.findUnique({ where: { tenantId } })
}

export async function getConfigByDomain(domain: string) {
  return db.whiteLabelConfig.findUnique({ where: { customDomain: domain } })
}

export async function updateConfig(tenantId: string, config: Partial<{ brandName: string; logoUrl: string; primaryColor: string; accentColor: string; fontFamily: string; customDomain: string; emailFromName: string; emailFromAddress: string; legalTermsUrl: string; legalPrivacyUrl: string; customCss: string }>) {
  return db.whiteLabelConfig.upsert({
    where: { tenantId },
    create: { tenantId, ...config },
    update: config,
  })
}

export async function getFeatureToggles(tenantId: string) {
  const toggles = await db.featureToggle.findMany({ where: { tenantId } })
  return Object.fromEntries(toggles.map((t) => [t.featureKey, t.enabled]))
}

export async function setFeatureToggle(tenantId: string, featureKey: string, enabled: boolean) {
  return db.featureToggle.upsert({
    where: { tenantId_featureKey: { tenantId, featureKey } },
    create: { tenantId, featureKey, enabled },
    update: { enabled },
  })
}

export async function resolveTenantForRequest(req: Request): Promise<string | null> {
  const host = req.headers.get('host') || ''
  const config = await getConfigByDomain(host)
  if (config) return config.tenantId
  const tenantHeader = req.headers.get('x-tenant-id')
  return tenantHeader || null
}
