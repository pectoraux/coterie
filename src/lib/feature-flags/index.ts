/**
 * Feature Flag Platform — barrel.
 *
 * Re-exports:
 *   - `featureFlags` — the singleton `FeatureFlagService` instance.
 *   - `FeatureFlagService` class.
 *   - Types: `FlagContext`, `AudienceType`, `AudienceMode`, `FlagDetail`.
 *   - `DEFAULT_FLAGS` — the default flag catalog.
 *
 * Server-only.
 */

export {
  featureFlags,
  FeatureFlagService,
  DEFAULT_FLAGS,
} from './service'

export type {
  FlagContext,
  AudienceType,
  AudienceMode,
  FlagDetail,
  DefaultFlag,
} from './service'
