/**
 * Push provider registry + factory.
 *
 * The default provider is `WebPushProvider`. To swap in a different backend
 * (e.g. direct FCM, OneSignal, SNS), call `registerPushProvider` once during
 * server bootstrap (e.g. in a module-level side-effect or `instrumentation.ts`).
 *
 *   import { registerPushProvider } from '@/lib/push'
 *   registerPushProvider(new MyFcmProvider())
 *
 * Server-only.
 */
import 'server-only'

import { getWebPushProvider, WebPushProvider } from './web-push'
import type { PushProvider } from './types'

export type { PushProvider, PushPayload, PushSendResult, PushSubscriptionPayload } from './types'
export { WebPushProvider, getWebPushProvider } from './web-push'

let active: PushProvider | null = null

export function registerPushProvider(provider: PushProvider): void {
  active = provider
}

export function getPushProvider(): PushProvider {
  if (!active) active = getWebPushProvider()
  return active
}
