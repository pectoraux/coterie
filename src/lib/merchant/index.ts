/**
 * Merchant / Partner Platform (L6) — barrel.
 *
 * Server-only.
 */

export {
  getMerchantForUser,
  createMerchant,
  getMerchantDashboard,
  listMerchantSettlements,
  requestSettlement,
  listMerchantStaff,
  inviteStaff,
  listMerchantApiKeys,
  generateMerchantApiKey,
  revokeMerchantApiKey,
  adminListMerchants,
  adminUpdateMerchantStatus,
  requireMerchantForUser,
  findUserByEmailOrHandle,
  findMerchantByApiKey,
  MERCHANT_SETTLEMENT_PERIOD_MS,
} from './service'
export type {
  CreateMerchantInput,
  MerchantDTO,
  MerchantDashboard,
  MerchantApiKeyDTO,
} from './service'
