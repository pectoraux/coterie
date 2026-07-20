/**
 * Identity provider registry (L4).
 *
 * Maps a provider name to a concrete `IdentityProvider` implementation.
 * The registry is the only place that knows which providers exist — the
 * service layer (`src/lib/identity/service.ts`) calls
 * `getIdentityProvider(name)` and stays vendor-agnostic.
 *
 * Server-only.
 */

import type { IdentityProvider } from './provider'
import { ghanaCardProvider } from './providers/ghana-card'
import { passportProvider } from './providers/passport'
import { manualProvider } from './providers/manual'

const REGISTRY: Record<string, IdentityProvider> = {
  ghana_card_api: ghanaCardProvider,
  ghana_card: ghanaCardProvider, // alias for document-type→provider lookups
  passport: passportProvider,
  jumio: passportProvider, // Jumio is wired through the passport provider stub
  onfido: passportProvider, // Onfido is wired through the passport provider stub
  manual: manualProvider,
}

/**
 * Return the identity provider registered under `name`. Throws if the
 * provider is unknown.
 */
export function getIdentityProvider(name: string): IdentityProvider {
  const provider = REGISTRY[name]
  if (!provider) {
    throw new Error(
      `Unknown identity provider '${name}'. Available: ${Object.keys(REGISTRY).join(', ')}.`,
    )
  }
  return provider
}

/**
 * Resolve which provider to use for a given document type. The document
 * type is the user-facing concept (`ghana_card`, `passport`,
 * `driver_license`); the provider is the actual vendor implementation.
 */
export function providerForDocumentType(
  documentType: string,
): IdentityProvider {
  switch (documentType) {
    case 'ghana_card':
      return ghanaCardProvider
    case 'passport':
    case 'driver_license':
      // driver_license falls back to the passport provider stub for now
      // (no dedicated driver-license vendor integration yet).
      return passportProvider
    default:
      return manualProvider
  }
}

/** List all registered provider names. */
export function listIdentityProviderNames(): string[] {
  return Object.keys(REGISTRY)
}
