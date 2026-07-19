/**
 * OpenAPI 3.1 specification builder.
 *
 * Produces a single canonical `OpenAPIDocument` describing every Coterie
 * API route, DTO, security scheme, PaySwap webhook, and domain event. The
 * document is consumed by:
 *
 *   - `src/app/api-doc/route.ts` — serves the spec as JSON.
 *   - `src/app/api-doc/page.tsx` — Swagger UI (CDN) reading that JSON.
 *   - `src/app/redoc/page.tsx`   — Redoc (CDN) reading that JSON.
 *   - `scripts/generate-openapi.ts` — writes `docs/openapi.json` for CI.
 *
 * Components are derived from the actual DTO definitions in
 * `@/lib/api/dto` (kept in sync by hand) and the PaySwap webhook envelope
 * in `@/lib/payment/providers/payswap/webhook-handler`.
 *
 * OpenAPI 3.1 is JSON-Schema-2020-12 compatible (so we use `type: object`
 * with `properties` rather than the legacy `nullable: true` — nullability
 * is expressed via `type: ["string", "null"]`).
 *
 * Server-only. No routes. No tests.
 */

import { buildRoutes } from './routes'
import { buildWebhooks, registerWebhookSchema } from './webhooks'
import { DomainEventSchema, domainEventCatalog } from './events'
import {
  type SchemaObject,
  type ParameterObject,
  type ResponseObject,
  type RequestBodyObject,
  type OperationObject,
  type PathItemObject,
  type SecuritySchemeObject,
  type WebhookObject,
  type InfoObject,
  type ServerObject,
  type TagObject,
  type OpenAPIDocument,
  responses,
  paginationParams,
} from './helpers'

// Re-export for downstream consumers (api-doc route, page, etc.).
export type {
  SchemaObject,
  ParameterObject,
  ResponseObject,
  RequestBodyObject,
  OperationObject,
  PathItemObject,
  SecuritySchemeObject,
  WebhookObject,
  InfoObject,
  ServerObject,
  TagObject,
  OpenAPIDocument,
}
export { responses, paginationParams } from './helpers'

// ─────────────────────────────────────────────────────────────────────────────
// Version + metadata
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Read the version from package.json at module-eval time. `resolveJsonModule`
 * is enabled in tsconfig — if it ever gets disabled, fall back to "0.0.0".
 */
import pkg from '../../../package.json' with { type: 'json' }
const APP_VERSION: string = (pkg as { version?: string }).version ?? '0.0.0'

/** Public base URL — defaults to localhost for dev. */
function serverUrl(): string {
  return (
    process.env.NEXTAUTH_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    'http://localhost:3000'
  ).replace(/\/$/, '')
}

// ─────────────────────────────────────────────────────────────────────────────
// Common schema helpers
// ─────────────────────────────────────────────────────────────────────────────

/** A nullable string — JSON-Schema 2020-12 form. */
const nullableString: SchemaObject = { type: ['string', 'null'] }
const nullableNumber: SchemaObject = { type: ['number', 'null'] }
const nullableDate: SchemaObject = {
  type: ['string', 'null'],
  format: 'date-time',
}

/** ISO date-time string. */
const dateTime: SchemaObject = { type: 'string', format: 'date-time' }

/** Standard error envelope (RFC 7807 problem+json). */
const ProblemSchema: SchemaObject = {
  type: 'object',
  description: 'RFC 7807 problem+json error envelope. Every 4xx/5xx response uses this shape.',
  properties: {
    type: { type: 'string', description: 'A URI reference identifying the error type.', default: 'about:blank' },
    title: { type: 'string', description: 'Short, human-readable summary of the problem.' },
    status: { type: 'integer', description: 'HTTP status code.' },
    detail: { type: 'string', description: 'Human-readable explanation specific to this occurrence.' },
    code: { type: 'string', description: 'Machine-readable error code (e.g. VALIDATION_ERROR, INSUFFICIENT_FUNDS).' },
    requestId: { type: 'string', description: 'Internal request id — echo of the X-Request-Id response header.' },
    correlationId: { type: 'string', description: 'Cross-service correlation id (echo of X-Correlation-Id).' },
    retryAfter: { type: 'integer', description: 'Seconds to wait before retrying (429 only).' },
    fieldErrors: {
      type: 'object',
      description: 'Per-field validation errors (only present when code=VALIDATION_ERROR).',
      additionalProperties: { type: 'array', items: { type: 'string' } },
    },
    details: {
      type: 'object',
      description: 'Optional structured details (free-form, code-specific).',
      additionalProperties: true,
    },
  },
  required: ['type', 'title', 'status'],
}

// ─────────────────────────────────────────────────────────────────────────────
// DTO component schemas — mirror the interfaces in `@/lib/api/dto`
// ─────────────────────────────────────────────────────────────────────────────

const VerificationSchema: SchemaObject = {
  type: 'object',
  description: 'A verification badge on a profile (STD, height, weight, photography, video, appearance).',
  properties: {
    category: { type: 'string', enum: ['std', 'height', 'weight', 'photography', 'video', 'appearance'] },
    status: { type: 'string', enum: ['pending', 'verified', 'expired', 'rejected'] },
    value: nullableString,
    provider: nullableString,
    issuedAt: nullableDate,
    expiresAt: nullableDate,
  },
  required: ['category', 'status', 'value', 'provider', 'issuedAt', 'expiresAt'],
}

const ProfileOwnerSchema: SchemaObject = {
  type: 'object',
  description: 'Compact owner info embedded inside a ProfileDTO.',
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    handle: { type: 'string' },
    avatarUrl: nullableString,
    verifications: { type: 'array', items: { $ref: '#/components/schemas/Verification' } },
  },
  required: ['id', 'name', 'handle', 'avatarUrl', 'verifications'],
}

const ProfileSchema: SchemaObject = {
  type: 'object',
  description: 'A profile listed on the discovery market.',
  properties: {
    id: { type: 'string' },
    ownerId: { type: 'string' },
    owner: { $ref: '#/components/schemas/ProfileOwner' },
    tagline: { type: 'string' },
    description: { type: 'string' },
    city: { type: 'string' },
    lat: { type: 'number' },
    lng: { type: 'number' },
    distanceKm: { type: 'number' },
    monthlyPrice: { type: 'number' },
    yearlyPrice: { type: 'number' },
    maxPartners: { type: 'integer' },
    activePartners: { type: 'integer' },
    slotsRemaining: { type: 'integer' },
    minDuration: { type: 'string', enum: ['monthly', 'yearly'] },
    hagglingEnabled: { type: 'boolean' },
    exclusivityOpen: { type: 'boolean' },
    ratingAvg: { type: 'number' },
    ratingCount: { type: 'integer' },
    responseRate: { type: 'number' },
    aiScore: { type: 'number', description: '0-100 recommendation score.' },
    matchReasons: { type: 'array', items: { type: 'string' } },
  },
  required: ['id', 'ownerId', 'owner', 'tagline', 'description', 'city', 'lat', 'lng', 'distanceKm', 'monthlyPrice', 'yearlyPrice', 'maxPartners', 'activePartners', 'slotsRemaining', 'minDuration', 'hagglingEnabled', 'exclusivityOpen', 'ratingAvg', 'ratingCount', 'responseRate', 'aiScore', 'matchReasons'],
}

const ApplicationSchema: SchemaObject = {
  type: 'object',
  description: 'A partnership application submitted by a user.',
  properties: {
    id: { type: 'string' },
    profileId: { type: 'string' },
    applicantId: { type: 'string' },
    applicant: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        handle: { type: 'string' },
        avatarUrl: nullableString,
        ratingAvg: { type: 'number' },
      },
      required: ['id', 'name', 'handle', 'avatarUrl', 'ratingAvg'],
    },
    profile: {
      type: ['object', 'null'],
      properties: {
        id: { type: 'string' },
        tagline: { type: 'string' },
        ownerId: { type: 'string' },
        owner: { type: 'object', properties: { name: { type: 'string' }, avatarUrl: nullableString }, required: ['name', 'avatarUrl'] },
      },
    },
    duration: { type: 'string', enum: ['monthly', 'yearly'] },
    slotsRequested: { type: 'integer' },
    exclusiveAll: { type: 'boolean' },
    offeredPrice: nullableNumber,
    message: nullableString,
    status: { type: 'string', enum: ['pending', 'accepted', 'rejected', 'countered'] },
    awardedSlots: nullableNumber,
    counterPrice: nullableNumber,
    createdAt: dateTime,
  },
  required: ['id', 'profileId', 'applicantId', 'applicant', 'profile', 'duration', 'slotsRequested', 'exclusiveAll', 'offeredPrice', 'message', 'status', 'awardedSlots', 'counterPrice', 'createdAt'],
}

const PartnershipSchema: SchemaObject = {
  type: 'object',
  description: 'An active (or historical) partnership between a holder and a profile owner.',
  properties: {
    id: { type: 'string' },
    profileId: { type: 'string' },
    profile: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        tagline: { type: 'string' },
        monthlyPrice: { type: 'number' },
        yearlyPrice: { type: 'number' },
      },
      required: ['id', 'tagline', 'monthlyPrice', 'yearlyPrice'],
    },
    ownerId: { type: 'string' },
    owner: {
      type: 'object',
      properties: { id: { type: 'string' }, name: { type: 'string' }, handle: { type: 'string' }, avatarUrl: nullableString },
      required: ['id', 'name', 'handle', 'avatarUrl'],
    },
    holderId: { type: 'string' },
    holder: {
      type: 'object',
      properties: { id: { type: 'string' }, name: { type: 'string' }, handle: { type: 'string' }, avatarUrl: nullableString },
      required: ['id', 'name', 'handle', 'avatarUrl'],
    },
    duration: { type: 'string', enum: ['monthly', 'yearly'] },
    slots: { type: 'integer' },
    pricePaid: { type: 'number', description: 'Alias of pricePerCycle for UI compatibility.' },
    status: { type: 'string', description: 'Internal state-machine value (active, paused, suspended, terminated, renewing, …).' },
    startDate: dateTime,
    endDate: dateTime,
    active: { type: 'boolean' },
    meetingsThisMonth: { type: 'integer' },
    ratingGiven: nullableNumber,
    role: { type: 'string', enum: ['subscriber', 'owner'], description: 'Set on /api/partnerships responses to indicate which side the requesting user is on.' },
  },
  required: ['id', 'profileId', 'profile', 'ownerId', 'owner', 'holderId', 'holder', 'duration', 'slots', 'pricePaid', 'status', 'startDate', 'endDate', 'active', 'meetingsThisMonth', 'ratingGiven'],
}

const WalletSchema: SchemaObject = {
  type: 'object',
  description: 'User Twin-Token wallet summary.',
  properties: {
    balance: { type: 'number' },
    currency: { type: 'string' },
    walletAddress: { type: 'string' },
    pendingPayout: { type: 'number' },
    lockedReserve: { type: 'number', description: 'Funds reserved for in-flight withdrawals / payouts.' },
  },
  required: ['balance', 'currency', 'walletAddress', 'pendingPayout', 'lockedReserve'],
}

const AppConfigSchema: SchemaObject = {
  type: 'object',
  description: 'Platform-wide configuration (admin-managed).',
  properties: {
    maxProfilesSubscribed: { type: 'integer' },
    maxPartnersPerProfile: { type: 'integer' },
    platformFeePct: { type: 'number' },
    upkeepPct: { type: 'number' },
    reservePct: { type: 'number' },
    escrowPct: { type: 'number' },
    blockchain: { type: 'string', enum: ['Stellar', 'Ethereum', 'Polygon', 'BNB', 'Base', 'Solana'] },
    paymentProvider: { type: 'string' },
    ratingPayoutMap: {
      type: 'array',
      description: 'Per-star payout percentage (1-5).',
      items: {
        type: 'object',
        properties: {
          rating: { type: 'integer', minimum: 1, maximum: 5 },
          payoutPct: { type: 'number' },
        },
        required: ['rating', 'payoutPct'],
      },
    },
  },
  required: ['maxProfilesSubscribed', 'maxPartnersPerProfile', 'platformFeePct', 'upkeepPct', 'reservePct', 'escrowPct', 'blockchain', 'ratingPayoutMap'],
}

const TransactionSchema: SchemaObject = {
  type: 'object',
  description: 'A wallet ledger transaction (deposit, withdrawal, subscription, upkeep, payout, fee, reserve, escrow, refund).',
  properties: {
    id: { type: 'string' },
    type: { type: 'string', enum: ['deposit', 'withdraw', 'subscription', 'upkeep', 'payout', 'fee', 'reserve', 'escrow', 'refund'] },
    amount: { type: 'number' },
    currency: { type: 'string' },
    status: { type: 'string' },
    description: nullableString,
    intentId: nullableString,
    blockchainHash: nullableString,
    createdAt: dateTime,
  },
  required: ['id', 'type', 'amount', 'currency', 'status', 'description', 'intentId', 'blockchainHash', 'createdAt'],
}

const RatingSchema: SchemaObject = {
  type: 'object',
  description: 'A subscriber or owner rating submitted for a month.',
  properties: {
    id: { type: 'string' },
    profileId: nullableString,
    role: { type: 'string', enum: ['subscriber', 'owner'] },
    month: { type: 'string', description: 'YYYY-MM' },
    average: { type: 'number' },
    politeness: nullableNumber,
    honesty: nullableNumber,
    reliability: nullableNumber,
    commitments: nullableNumber,
    authenticity: nullableNumber,
    communication: nullableNumber,
    appointments: nullableNumber,
    matching: nullableNumber,
    comment: nullableString,
    counterparty: {
      type: 'object',
      properties: { id: { type: 'string' }, name: { type: 'string' }, avatarUrl: nullableString },
      required: ['id', 'name', 'avatarUrl'],
    },
    createdAt: dateTime,
  },
  required: ['id', 'profileId', 'role', 'month', 'average', 'counterparty', 'createdAt'],
}

const MeetingSchema: SchemaObject = {
  type: 'object',
  description: 'An offline meeting verification (BLE proximity + GPS + duration + signature).',
  properties: {
    id: { type: 'string' },
    partnershipId: nullableString,
    initiatorId: { type: 'string' },
    initiator: {
      type: 'object',
      properties: { id: { type: 'string' }, name: { type: 'string' }, avatarUrl: nullableString },
      required: ['id', 'name', 'avatarUrl'],
    },
    receiverId: { type: 'string' },
    receiver: {
      type: 'object',
      properties: { id: { type: 'string' }, name: { type: 'string' }, avatarUrl: nullableString },
      required: ['id', 'name', 'avatarUrl'],
    },
    status: { type: 'string', enum: ['pending', 'in_progress', 'verified', 'failed', 'synced'] },
    distanceM: nullableNumber,
    durationSec: nullableNumber,
    signature: nullableString,
    verifiedAt: nullableDate,
    syncedAt: nullableDate,
    createdAt: dateTime,
  },
  required: ['id', 'partnershipId', 'initiatorId', 'initiator', 'receiverId', 'receiver', 'status', 'distanceM', 'durationSec', 'signature', 'verifiedAt', 'syncedAt', 'createdAt'],
}

const SwapSchema: SchemaObject = {
  type: 'object',
  description: 'A subscriber-market or owner-market swap request.',
  properties: {
    id: { type: 'string' },
    market: { type: 'string', enum: ['subscriber', 'owner'] },
    mode: { type: 'string', enum: ['temporary', 'permanent'] },
    requesterId: { type: 'string' },
    requester: {
      type: 'object',
      properties: { id: { type: 'string' }, name: { type: 'string' }, avatarUrl: nullableString },
      required: ['id', 'name', 'avatarUrl'],
    },
    offererId: { type: 'string' },
    offerer: {
      type: 'object',
      properties: { id: { type: 'string' }, name: { type: 'string' }, avatarUrl: nullableString },
      required: ['id', 'name', 'avatarUrl'],
    },
    requestProfileId: nullableString,
    offerProfileId: nullableString,
    status: { type: 'string', enum: ['pending', 'accepted', 'rejected'] },
    effectiveAt: nullableDate,
    createdAt: dateTime,
    isMine: { type: 'boolean', description: 'True if the requesting user is the requester.' },
  },
  required: ['id', 'market', 'mode', 'requesterId', 'requester', 'offererId', 'offerer', 'requestProfileId', 'offerProfileId', 'status', 'effectiveAt', 'createdAt'],
}

const LotterySchema: SchemaObject = {
  type: 'object',
  description: 'A lottery where the winner receives a partnership subscription.',
  properties: {
    id: { type: 'string' },
    creatorId: { type: 'string' },
    creator: {
      type: 'object',
      properties: { id: { type: 'string' }, name: { type: 'string' }, avatarUrl: nullableString },
      required: ['id', 'name', 'avatarUrl'],
    },
    targetProfileId: nullableString,
    targetProfile: {
      type: ['object', 'null'],
      properties: {
        id: { type: 'string' },
        tagline: { type: 'string' },
        owner: { type: 'object', properties: { name: { type: 'string' }, avatarUrl: nullableString }, required: ['name', 'avatarUrl'] },
      },
    },
    title: { type: 'string' },
    description: { type: 'string' },
    ticketPrice: { type: 'number' },
    maxTickets: { type: 'integer' },
    ticketsSold: { type: 'integer' },
    targetDuration: { type: 'string', enum: ['monthly', 'yearly'] },
    targetSlots: { type: 'integer' },
    status: { type: 'string', enum: ['open', 'drawing', 'completed'] },
    drawAt: dateTime,
    winnerId: nullableString,
    myTickets: { type: 'integer', description: 'Tickets the current user holds in this lottery.' },
    createdAt: dateTime,
  },
  required: ['id', 'creatorId', 'creator', 'targetProfileId', 'targetProfile', 'title', 'description', 'ticketPrice', 'maxTickets', 'ticketsSold', 'targetDuration', 'targetSlots', 'status', 'drawAt', 'winnerId', 'myTickets', 'createdAt'],
}

const MessageSchema: SchemaObject = {
  type: 'object',
  description: 'A chat message between two partners.',
  properties: {
    id: { type: 'string' },
    conversationId: { type: 'string' },
    senderId: { type: 'string' },
    body: { type: 'string' },
    kind: { type: 'string', enum: ['text', 'photo', 'video', 'voice', 'video_call'] },
    createdAt: dateTime,
    mine: { type: 'boolean', description: 'True if the requesting user is the sender.' },
  },
  required: ['id', 'conversationId', 'senderId', 'body', 'kind', 'createdAt', 'mine'],
}

const ConversationSchema: SchemaObject = {
  type: 'object',
  description: 'A chat conversation between two partners.',
  properties: {
    id: { type: 'string' },
    partnerId: { type: 'string' },
    partnerName: { type: 'string' },
    partnerHandle: { type: 'string' },
    partnerAvatarUrl: nullableString,
    lastMessage: nullableString,
    lastAt: nullableDate,
    unreadCount: { type: 'integer' },
  },
  required: ['id', 'partnerId', 'partnerName', 'partnerAvatarUrl', 'unreadCount'],
}

const NotificationSchema: SchemaObject = {
  type: 'object',
  description: 'An in-app notification delivered to a user.',
  properties: {
    id: { type: 'string' },
    channel: { type: 'string', enum: ['in_app', 'email', 'push', 'sms'] },
    type: { type: 'string' },
    title: { type: 'string' },
    body: { type: 'string' },
    data: { type: ['object', 'null'], additionalProperties: true },
    readAt: nullableDate,
    sentAt: nullableDate,
    state: { type: 'string', enum: ['pending', 'sent', 'delivered', 'failed'] },
    createdAt: dateTime,
  },
  required: ['id', 'channel', 'type', 'title', 'body', 'data', 'readAt', 'sentAt', 'state', 'createdAt'],
}

const PaginatedResultSchema = (itemSchema: SchemaObject): SchemaObject => ({
  type: 'object',
  description: 'Cursor-paginated list response.',
  properties: {
    items: { type: 'array', items: itemSchema },
    nextCursor: nullableString,
    total: { type: 'integer' },
  },
  required: ['items', 'nextCursor', 'total'],
})

const UserSummarySchema: SchemaObject = {
  type: 'object',
  description: 'Compact user reference (id + name + handle + avatar).',
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    handle: { type: 'string' },
    avatarUrl: nullableString,
  },
  required: ['id', 'name', 'handle', 'avatarUrl'],
}

const UserSchema: SchemaObject = {
  type: 'object',
  description: 'Full user object (current user /me or admin users).',
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    handle: { type: 'string' },
    email: { type: 'string', format: 'email' },
    role: { type: 'string', enum: ['USER', 'SUBSCRIBER', 'OWNER', 'ADMIN', 'SUPER_ADMIN', 'SUPPORT', 'FINANCE'] },
    status: { type: 'string', enum: ['active', 'suspended', 'locked', 'pending'] },
    avatarUrl: nullableString,
    bio: nullableString,
    twinBalance: { type: 'number' },
    walletAddress: nullableString,
    createdAt: dateTime,
  },
  required: ['id', 'name', 'handle', 'email', 'role', 'status'],
}

// ─────────────────────────────────────────────────────────────────────────────
// Security schemes
// ─────────────────────────────────────────────────────────────────────────────

export const securitySchemes: Record<string, SecuritySchemeObject> = {
  credentialsAuth: {
    type: 'apiKey',
    in: 'cookie',
    name: 'next-auth.session-token',
    description:
      'NextAuth.js cookie-based session. Acquired via POST /api/auth/callback/credentials (sign-in). ' +
      'The browser automatically sends this cookie on every same-origin request. ' +
      'API clients that cannot use cookies should request a bearer token instead.',
  },
  bearerAuth: {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'API-Key',
    description:
      'Personal API key (sent as `Authorization: Bearer <key>`). For server-to-server or CLI clients ' +
      'that cannot use cookies. Keys are issued via the in-app settings page (future) and stored hashed.',
  },
  webhookSignature: {
    type: 'apiKey',
    in: 'header',
    name: 'X-PaySwap-Signature',
    description:
      'HMAC-SHA256 of the raw request body using PAYSWAP_WEBHOOK_SECRET, sent as a lowercase hex digest ' +
      'in the `X-PaySwap-Signature` header. Verified with `timingSafeEqual` to prevent timing oracles. ' +
      'Only applies to `POST /api/webhooks/payswap`.',
  },
}

// ─────────────────────────────────────────────────────────────────────────────
// Tag catalog
// ─────────────────────────────────────────────────────────────────────────────

export const tagCatalog: TagObject[] = [
  { name: 'auth', description: 'Sign-up, sign-in, sign-out, email verification, devices, sessions, security events.' },
  { name: 'onboarding', description: 'Multi-step onboarding flow (profile, interests, preferences, verifications, complete).' },
  { name: 'discovery', description: 'AI-scored profile discovery feed with filters, search, geo, and sort.' },
  { name: 'profiles', description: 'Profile detail pages.' },
  { name: 'applications', description: 'Submit / accept / reject / counter partnership applications.' },
  { name: 'partnerships', description: 'List active, pending, and historical partnerships (subscriber + owner).' },
  { name: 'wallet', description: 'Wallet summary + Twin-Token deposit / withdraw / transfer operations.' },
  { name: 'payments', description: 'Wallet ledger transactions + payment intents (admin).' },
  { name: 'verifications', description: 'Purchase verification services (STD, height, weight, photography, video, appearance).' },
  { name: 'ratings', description: 'Submit subscriber / owner ratings; view reputation.' },
  { name: 'meetings', description: 'Offline meeting verification (BLE proximity + GPS + signature).' },
  { name: 'swaps', description: 'Subscriber- and owner-market swap requests.' },
  { name: 'lotteries', description: 'Create / list / buy tickets for partnership lotteries.' },
  { name: 'chat', description: 'Conversations + messages between active partners.' },
  { name: 'admin', description: 'Admin-only endpoints (users, partnerships, wallets, withdrawals, verifications, audit, queue, policies, feature flags, meetings, lotteries, applications).' },
  { name: 'webhooks', description: 'Inbound PaySwap webhook receiver.' },
  { name: 'system', description: 'Health, readiness, metrics, feature-flags, config, search.' },
]

// ─────────────────────────────────────────────────────────────────────────────
// Components / schemas registry
// ─────────────────────────────────────────────────────────────────────────────

export const components: OpenAPIDocument['components'] = {
  schemas: {
    Problem: ProblemSchema,
    Verification: VerificationSchema,
    ProfileOwner: ProfileOwnerSchema,
    Profile: ProfileSchema,
    Application: ApplicationSchema,
    Partnership: PartnershipSchema,
    Wallet: WalletSchema,
    AppConfig: AppConfigSchema,
    Transaction: TransactionSchema,
    Rating: RatingSchema,
    Meeting: MeetingSchema,
    Swap: SwapSchema,
    Lottery: LotterySchema,
    Message: MessageSchema,
    Conversation: ConversationSchema,
    Notification: NotificationSchema,
    User: UserSchema,
    UserSummary: UserSummarySchema,
    PaginatedProfiles: PaginatedResultSchema({ $ref: '#/components/schemas/Profile' }),
    PaginatedApplications: PaginatedResultSchema({ $ref: '#/components/schemas/Application' }),
    PaginatedPartnerships: PaginatedResultSchema({ $ref: '#/components/schemas/Partnership' }),
    PaginatedTransactions: PaginatedResultSchema({ $ref: '#/components/schemas/Transaction' }),
    PaginatedRatings: PaginatedResultSchema({ $ref: '#/components/schemas/Rating' }),
    PaginatedMeetings: PaginatedResultSchema({ $ref: '#/components/schemas/Meeting' }),
    PaginatedSwaps: PaginatedResultSchema({ $ref: '#/components/schemas/Swap' }),
    PaginatedLotteries: PaginatedResultSchema({ $ref: '#/components/schemas/Lottery' }),
    PaginatedMessages: PaginatedResultSchema({ $ref: '#/components/schemas/Message' }),
    PaginatedConversations: PaginatedResultSchema({ $ref: '#/components/schemas/Conversation' }),
    PaginatedNotifications: PaginatedResultSchema({ $ref: '#/components/schemas/Notification' }),
    PaginatedUsers: PaginatedResultSchema({ $ref: '#/components/schemas/User' }),
    DomainEvent: DomainEventSchema,
  },
  securitySchemes,
  parameters: {
    Limit: paginationParams[0]!,
    Cursor: paginationParams[1]!,
  },
  responses: {
    BadRequest: responses.badRequest(),
    Unauthorized: responses.unauthorized(),
    Forbidden: responses.forbidden(),
    NotFound: responses.notFound(),
    Conflict: responses.conflict(),
    Unprocessable: responses.unprocessable(),
    TooManyRequests: responses.tooMany(),
    InternalServerError: responses.internal(),
  },
}

// ─────────────────────────────────────────────────────────────────────────────
// buildSpec — assemble the full document
// ─────────────────────────────────────────────────────────────────────────────

export function buildSpec(): OpenAPIDocument {
  // Register the PaySwap webhook envelope schema in the components bag.
  registerWebhookSchema(components)
  const doc: OpenAPIDocument = {
    openapi: '3.1.0',
    info: {
      title: 'Coterie Partnership Platform API',
      version: APP_VERSION,
      description: [
        '# Coterie API',
        '',
        'Exclusive paid-partnership platform. AI-scored discovery, atomic wallet operations,',
        'offline meeting verification, swap marketplace, partnership lotteries, and a fully',
        'audited admin panel.',
        '',
        '## Authentication',
        '',
        '- **Cookie-based** (default for the web UI): the `next-auth.session-token` cookie is set on',
        '  sign-in and sent automatically by browsers. Acquire it via',
        '  `POST /api/auth/callback/credentials`.',
        '- **Bearer API key** (for server-to-server / CLI): send `Authorization: Bearer <key>`.',
        '  Keys are issued in the in-app settings page.',
        '',
        '## Conventions',
        '',
        '- Every error response uses RFC 7807 `application/problem+json`.',
        '- Every response carries `X-Request-Id`, `X-Correlation-Id`, and `X-Trace-Id` headers',
        '  for distributed-tracing correlation.',
        '- Mutating endpoints require the `Origin` header to match the `Host` (CSRF guard).',
        '- All write endpoints are idempotent on the `Idempotency-Key` header when supported.',
        '',
        '## Webhooks',
        '',
        'PaySwap delivers signed webhook events to `POST /api/webhooks/payswap`. See the',
        '`webhooks` section of this document for the event catalog.',
      ].join('\n'),
      contact: {
        name: 'Coterie Security Team',
        email: 'security@coterie.app',
        url: 'https://coterie.app/.well-known/security.txt',
      },
      license: {
        name: 'Proprietary',
        url: 'https://coterie.app/terms',
      },
      termsOfService: 'https://coterie.app/terms',
    },
    servers: [
      { url: serverUrl(), description: 'Default deployment (NEXTAUTH_URL).' },
      { url: 'https://coterie.app', description: 'Production (assumed).' },
    ],
    tags: tagCatalog,
    paths: buildRoutes(),
    webhooks: buildWebhooks(),
    components,
    security: [{ credentialsAuth: [] }, { bearerAuth: [] }],
  }
  // Attach the domain-event catalog as a custom `x-domain-events` extension
  // on the document root. This is a non-standard OpenAPI extension — Redoc +
  // Swagger UI ignore unknown top-level fields, but the JSON still carries
  // the catalog for tooling that knows to look for it.
  ;(doc as unknown as Record<string, unknown>)['x-domain-events'] = domainEventCatalog()
  return doc
}

// ─────────────────────────────────────────────────────────────────────────────
// openApiSpec — the built document (evaluated once on first import).
// ─────────────────────────────────────────────────────────────────────────────

export const openApiSpec: OpenAPIDocument = buildSpec()
