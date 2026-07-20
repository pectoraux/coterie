/**
 * Storage provider registry + factory.
 *
 * Resolves a singleton `StorageProvider` based on the `STORAGE_PROVIDER`
 * env var (one of `local | s3 | gcs | firebase`, default `local`). The
 * instance is cached for the lifetime of the process.
 *
 * Throws on misconfiguration (missing required env vars for the chosen
 * provider).
 *
 * Server-only.
 */

import type { StorageProvider } from './provider'
import { LocalStorageProvider } from './providers/local-storage'

let cached: StorageProvider | null = null

export type StorageProviderName = 'local' | 's3' | 'gcs' | 'firebase'

function resolveName(): StorageProviderName {
  const raw = (process.env.STORAGE_PROVIDER || 'local').toLowerCase()
  if (raw === 's3' || raw === 'gcs' || raw === 'firebase' || raw === 'local') {
    return raw
  }
  throw new Error(
    `Unknown STORAGE_PROVIDER "${raw}" — expected one of: local, s3, gcs, firebase`,
  )
}

function instantiate(name: StorageProviderName): StorageProvider {
  switch (name) {
    case 'local':
      return new LocalStorageProvider()
    case 's3': {
      // Lazy require — keeps the AWS SDK out of bundles that don't use it.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { S3StorageProvider } = require('./providers/s3-storage')
      return new S3StorageProvider()
    }
    case 'gcs': {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { GCSStorageProvider } = require('./providers/gcs-storage')
      return new GCSStorageProvider()
    }
    case 'firebase': {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { FirebaseStorageProvider } = require('./providers/firebase-storage')
      return new FirebaseStorageProvider()
    }
  }
}

/** Returns the configured storage provider. Cached per-process. */
export function getStorageProvider(): StorageProvider {
  if (cached) return cached
  const name = resolveName()
  cached = instantiate(name)
  return cached
}

/**
 * Test-only escape hatch — resets the cached provider so a subsequent
 * `getStorageProvider()` call re-reads env vars. Production code should
 * not call this.
 */
export function resetStorageProviderCache(): void {
  cached = null
}
