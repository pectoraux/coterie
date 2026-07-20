import { db } from '@/lib/db'
import { sha256 } from '@/lib/crypto'

export async function submitPlugin(developerId: string, data: { name: string; displayName: string; description?: string; category: string; version: string; manifest: Record<string, unknown> }) {
  return db.plugin.create({
    data: {
      developerId,
      name: data.name,
      displayName: data.displayName,
      description: data.description,
      category: data.category,
      version: data.version,
      manifest: JSON.stringify(data.manifest),
      status: 'pending', // requires admin approval
    },
  })
}

export async function approvePlugin(id: string) {
  return db.plugin.update({ where: { id }, data: { status: 'approved' } })
}

export async function rejectPlugin(id: string) {
  return db.plugin.update({ where: { id }, data: { status: 'rejected' } })
}

export async function listPlugins(filter: { category?: string; status?: string }) {
  return db.plugin.findMany({
    where: filter,
    orderBy: { downloads: 'desc' },
    take: 50,
  })
}

export async function installPlugin(pluginId: string, userId?: string, tenantId?: string, config?: Record<string, unknown>) {
  const [install] = await Promise.all([
    db.pluginInstallation.create({
      data: { pluginId, userId, tenantId, config: config ? JSON.stringify(config) : null },
    }),
    db.plugin.update({ where: { id: pluginId }, data: { downloads: { increment: 1 } } }),
  ])
  return install
}

export async function uninstallPlugin(installationId: string) {
  return db.pluginInstallation.update({ where: { id: installationId }, data: { active: false } })
}

export async function getInstalledPlugins(userId?: string, tenantId?: string) {
  return db.pluginInstallation.findMany({
    where: { OR: [{ userId }, { tenantId }], active: true },
    include: { plugin: true },
  })
}
