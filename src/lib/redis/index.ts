/**
 * Redis abstraction — barrel.
 *
 * Coterie treats Redis as an OPTIONAL infrastructure dependency. This
 * barrel re-exports the full surface area:
 *
 *   - Client:   `getRedisClient`, `peekRedisClient`, `disconnectRedis`
 *   - Cache:    `getCache`, `getCacheAsync`, `Cache`, `MemoryCache`, `RedisCache`
 *   - Limiter:  `getRateLimiter`, `getRateLimiterAsync`, `rateLimit`, `RateLimiter`
 *   - Lock:     `getLock`, `getLockAsync`, `DistributedLock`
 *   - Presence: `setOnline`, `setOffline`, `isOnline`, `getOnlineUsers`,
 *                `setTyping`, `getTyping`,
 *                `incrementUnread`, `clearUnread`, `getUnread`
 *   - OTP:      `storeOtp`, `verifyOtp`, `peekOtp`, `invalidateOtp`,
 *                `storeMagicLink`, `consumeMagicLink`, `peekMagicLink`
 *
 * Server-only.
 */

export {
  getRedisClient,
  peekRedisClient,
  resetRedisClient,
  disconnectRedis,
  type Redis,
  type RedisMulti,
} from './client'

export {
  getCache,
  getCacheAsync,
  resetCache,
  disconnectCache,
  describeCache,
  type Cache,
  MemoryCache,
  RedisCache,
} from './cache'

export {
  getRateLimiter,
  getRateLimiterAsync,
  rateLimit,
  resetRateLimiter,
  type RateLimiter,
  type RateLimitResult,
  MemoryRateLimiter,
  RedisRateLimiter,
} from './rate-limiter'

export {
  getLock,
  getLockAsync,
  resetLock,
  type DistributedLock,
  MemoryLock,
  RedisLock,
} from './lock'

export {
  setOnline,
  setOffline,
  isOnline,
  getOnlineUsers,
  setTyping,
  getTyping,
  incrementUnread,
  clearUnread,
  getUnread,
  resetPresenceCache,
} from './presence'

export {
  storeOtp,
  verifyOtp,
  peekOtp,
  invalidateOtp,
  storeMagicLink,
  consumeMagicLink,
  peekMagicLink,
  resetOtpCache,
} from './otp'
