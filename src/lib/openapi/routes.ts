/**
 * OpenAPI route definitions — manual inventory of every Coterie API endpoint.
 *
 * Each `OperationObject` is hand-written by reading the actual route handler
 * in `src/app/api/`. The goal is fidelity, not auto-generation — the spec
 * is a source of truth that humans (and reviewers) can audit.
 *
 * Conventions:
 *   - Every write endpoint lists 400/401/403/409/500 responses (the relevant
 *     subset for that operation).
 *   - `operationId` follows `{verb}{Resource}` (camelCase) so it can be
 *     used by code generators.
 *   - `security` is omitted when an endpoint is public (sign-in, sign-up,
 *     webhooks, health) — the document-level `security` is applied.
 *   - `tags` match the catalog in `spec.ts`.
 *
 * Server-only. No routes. No tests.
 */

import type { OperationObject, PathItemObject, ParameterObject, RequestBodyObject, SchemaObject } from './helpers'
import { responses, paginationParams, makeProblemResponse } from './helpers'

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

const jsonBody = (schema: SchemaObject, description = 'Request body.'): RequestBodyObject => ({
  description,
  required: true,
  content: { 'application/json': { schema } },
})

/** Common 4xx/5xx set used by every authenticated mutating endpoint. */
const standardErrors = {
  400: responses.badRequest(),
  401: responses.unauthorized(),
  403: responses.forbidden(),
  500: responses.internal(),
}

const standardMutatingErrors = {
  400: responses.badRequest(),
  401: responses.unauthorized(),
  403: responses.forbidden(),
  404: responses.notFound(),
  409: responses.conflict(),
  500: responses.internal(),
}

const authedCookie = [{ credentialsAuth: [] }]
const authedBearer = [{ bearerAuth: [] }]
const authedEither = [{ credentialsAuth: [] }, { bearerAuth: [] }]

// ─────────────────────────────────────────────────────────────────────────────
// Schemas for request bodies (inline)
// ─────────────────────────────────────────────────────────────────────────────

const SignupBody: SchemaObject = {
  type: 'object',
  properties: {
    email: { type: 'string', format: 'email' },
    password: { type: 'string', minLength: 8 },
    name: { type: 'string', minLength: 2 },
  },
  required: ['email', 'password', 'name'],
}

const ApplyBody: SchemaObject = {
  type: 'object',
  properties: {
    profileId: { type: 'string' },
    duration: { type: 'string', enum: ['monthly', 'yearly'] },
    slotsRequested: { type: 'integer', minimum: 1 },
    exclusiveAll: { type: 'boolean' },
    offeredPrice: { type: 'number', nullable: true },
    message: { type: 'string', nullable: true },
  },
  required: ['profileId', 'duration', 'slotsRequested', 'exclusiveAll'],
}

const ApplicationActionBody: SchemaObject = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    action: { type: 'string', enum: ['accept', 'reject', 'counter'] },
    awardedSlots: { type: 'integer', nullable: true },
    counterPrice: { type: 'number', nullable: true },
  },
  required: ['id', 'action'],
}

const WalletDepositBody: SchemaObject = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['deposit', 'withdraw', 'transfer'] },
    amount: { type: 'number', minimum: 0.01 },
    currency: { type: 'string' },
    method: { type: 'string', description: 'Fiat method (card, bank, wallet).' },
    toUserId: { type: 'string', description: 'Required for `transfer`.' },
    purpose: { type: 'string', description: 'Optional transfer purpose.' },
    idempotencyKey: { type: 'string' },
  },
  required: ['action', 'amount', 'currency'],
}

const VerificationPurchaseBody: SchemaObject = {
  type: 'object',
  properties: {
    category: { type: 'string', enum: ['std', 'height', 'weight', 'photography', 'video', 'appearance'] },
  },
  required: ['category'],
}

const RatingSubmitBody: SchemaObject = {
  type: 'object',
  properties: {
    partnershipId: { type: 'string' },
    role: { type: 'string', enum: ['subscriber', 'owner'] },
    month: { type: 'string', description: 'YYYY-MM' },
    politeness: { type: 'integer', minimum: 1, maximum: 5 },
    honesty: { type: 'integer', minimum: 1, maximum: 5 },
    reliability: { type: 'integer', minimum: 1, maximum: 5 },
    commitments: { type: 'integer', minimum: 1, maximum: 5 },
    authenticity: { type: 'integer', minimum: 1, maximum: 5 },
    communication: { type: 'integer', minimum: 1, maximum: 5 },
    appointments: { type: 'integer', minimum: 1, maximum: 5 },
    matching: { type: 'integer', minimum: 1, maximum: 5 },
    comment: { type: 'string' },
  },
  required: ['partnershipId', 'role', 'month'],
}

const MeetingCreateBody: SchemaObject = {
  type: 'object',
  properties: {
    partnershipId: { type: 'string' },
    receiverId: { type: 'string' },
    proofHash: { type: 'string' },
    signature: { type: 'string' },
    distanceM: { type: 'number' },
    durationSec: { type: 'integer' },
  },
  required: ['partnershipId', 'receiverId'],
}

const SwapCreateBody: SchemaObject = {
  type: 'object',
  properties: {
    market: { type: 'string', enum: ['subscriber', 'owner'] },
    mode: { type: 'string', enum: ['temporary', 'permanent'] },
    offererHandle: { type: 'string' },
    offererId: { type: 'string' },
    requestProfileId: { type: 'string', nullable: true },
    offerProfileId: { type: 'string', nullable: true },
  },
  required: ['market', 'mode'],
}

const SwapActionBody: SchemaObject = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    action: { type: 'string', enum: ['accept', 'reject'] },
  },
  required: ['id', 'action'],
}

const LotteryCreateBody: SchemaObject = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    description: { type: 'string' },
    ticketPrice: { type: 'number', minimum: 0 },
    maxTickets: { type: 'integer', minimum: 1 },
    targetDuration: { type: 'string', enum: ['monthly', 'yearly'] },
    targetSlots: { type: 'integer', minimum: 1 },
    drawInDays: { type: 'integer', minimum: 1 },
    targetProfileId: { type: 'string', nullable: true },
  },
  required: ['title', 'description', 'ticketPrice', 'maxTickets', 'targetDuration', 'targetSlots', 'drawInDays'],
}

const LotteryBuyBody: SchemaObject = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    quantity: { type: 'integer', minimum: 1 },
  },
  required: ['id', 'quantity'],
}

const MessageSendBody: SchemaObject = {
  type: 'object',
  properties: {
    conversationId: { type: 'string' },
    body: { type: 'string' },
    kind: { type: 'string', enum: ['text', 'photo', 'video', 'voice', 'video_call'] },
  },
  required: ['conversationId', 'body', 'kind'],
}

const ConfigPatchBody: SchemaObject = {
  type: 'object',
  properties: {
    maxProfilesSubscribed: { type: 'integer' },
    maxPartnersPerProfile: { type: 'integer' },
    platformFeePct: { type: 'number' },
    upkeepPct: { type: 'number' },
    reservePct: { type: 'number' },
    escrowPct: { type: 'number' },
    blockchain: { type: 'string', enum: ['Stellar', 'Ethereum', 'Polygon', 'BNB', 'Base', 'Solana'] },
  },
}

const AdminUserActionBody: SchemaObject = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    action: { type: 'string', enum: ['suspend', 'reactivate', 'change-role'] },
    role: { type: 'string' },
  },
  required: ['id', 'action'],
}

const AdminWithdrawalActionBody: SchemaObject = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    action: { type: 'string', enum: ['approve', 'reject', 'mark-paid'] },
  },
  required: ['id', 'action'],
}

const OnboardingProfileBody: SchemaObject = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    handle: { type: 'string' },
    bio: { type: 'string' },
    city: { type: 'string' },
    lat: { type: 'number' },
    lng: { type: 'number' },
    avatarUrl: { type: 'string', nullable: true },
  },
}

const OnboardingInterestsBody: SchemaObject = {
  type: 'object',
  properties: {
    interests: { type: 'array', items: { type: 'string' } },
  },
}

const OnboardingPreferencesBody: SchemaObject = {
  type: 'object',
  properties: {
    minRating: { type: 'number' },
    maxMonthlyPrice: { type: 'number' },
    preferredCities: { type: 'array', items: { type: 'string' } },
  },
}

const OnboardingVerificationsBody: SchemaObject = {
  type: 'object',
  properties: {
    categories: { type: 'array', items: { type: 'string', enum: ['std', 'height', 'weight', 'photography', 'video', 'appearance'] } },
  },
}

const AdminPolicyBody: SchemaObject = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    description: { type: 'string' },
    rules: { type: 'array', items: { type: 'object', additionalProperties: true } },
  },
  required: ['name'],
}

const FeatureFlagBody: SchemaObject = {
  type: 'object',
  properties: {
    key: { type: 'string' },
    enabled: { type: 'boolean' },
    rolloutPct: { type: 'integer', minimum: 0, maximum: 100 },
    description: { type: 'string' },
  },
  required: ['key'],
}

const SearchBody: SchemaObject = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['reindex', 'ensure'] },
  },
}

const MediaUploadFormSchema: SchemaObject = {
  type: 'object',
  description: 'multipart/form-data with a single `file` field.',
  properties: {
    file: { type: 'string', format: 'binary' },
  },
  required: ['file'],
}

const ResendVerificationBody: SchemaObject = {
  type: 'object',
  properties: { email: { type: 'string', format: 'email' } },
  required: ['email'],
}

const VerifyEmailBody: SchemaObject = {
  type: 'object',
  properties: { token: { type: 'string' } },
  required: ['token'],
}

// ─────────────────────────────────────────────────────────────────────────────
// Path / parameter helpers
// ─────────────────────────────────────────────────────────────────────────────

const pathParam = (name: string, description: string): ParameterObject => ({
  name,
  in: 'path',
  required: true,
  description,
  schema: { type: 'string' },
})

// ─────────────────────────────────────────────────────────────────────────────
// Routes — grouped by tag for readability.
// ─────────────────────────────────────────────────────────────────────────────

export function buildRoutes(): Record<string, PathItemObject> {
  const paths: Record<string, PathItemObject> = {}

  // ── auth ────────────────────────────────────────────────────────────────
  paths['/api/auth/signup'] = {
    post: {
      tags: ['auth'],
      summary: 'Register a new account',
      description: 'Creates a USER-role account with email+password. Password is hashed with scrypt. A verification email is sent.',
      operationId: 'signup',
      requestBody: jsonBody(SignupBody),
      responses: {
        201: responses.created({ $ref: '#/components/schemas/User' }, 'Account created.'),
        400: responses.badRequest(),
        409: responses.conflict(),
        500: responses.internal(),
      },
    },
  }

  paths['/api/auth/callback/credentials'] = {
    post: {
      tags: ['auth'],
      summary: 'Sign-in (NextAuth credentials callback)',
      description: 'Internal NextAuth callback — invoked by the sign-in form. Rate-limited to 10 attempts / min per IP at the edge middleware.',
      operationId: 'signIn',
      requestBody: jsonBody({
        type: 'object',
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string' },
          csrfToken: { type: 'string' },
        },
        required: ['email', 'password'],
      }),
      responses: {
        200: responses.ok({ type: 'object', properties: { ok: { type: 'boolean' } } }, 'Session cookie set.'),
        401: responses.unauthorized(),
        429: responses.tooMany(),
      },
    },
  }

  paths['/api/auth/providers'] = {
    get: {
      tags: ['auth'],
      summary: 'List configured auth providers',
      operationId: 'listAuthProviders',
      responses: { 200: responses.ok({ type: 'object', additionalProperties: true }) },
    },
  }

  paths['/api/auth/verify-email'] = {
    post: {
      tags: ['auth'],
      summary: 'Verify the email on a fresh account',
      operationId: 'verifyEmail',
      requestBody: jsonBody(VerifyEmailBody),
      responses: { 200: responses.ok({ type: 'object' }), 400: responses.badRequest() },
    },
  }

  paths['/api/auth/resend-verification'] = {
    post: {
      tags: ['auth'],
      summary: 'Resend the email-verification token',
      operationId: 'resendVerification',
      requestBody: jsonBody(ResendVerificationBody),
      responses: { 200: responses.ok({ type: 'object' }), 429: responses.tooMany() },
    },
  }

  paths['/api/auth/signout-everywhere'] = {
    post: {
      tags: ['auth'],
      summary: 'Revoke every other session for the current user',
      operationId: 'signoutEverywhere',
      security: authedEither,
      responses: {
        200: responses.ok({ type: 'object', properties: { revoked: { type: 'integer' } } }),
        ...standardErrors,
      },
    },
  }

  paths['/api/auth/sessions'] = {
    get: {
      tags: ['auth'],
      summary: 'List the current user\'s active sessions',
      operationId: 'listSessions',
      security: authedEither,
      responses: { 200: responses.ok({ type: 'array', items: { type: 'object', additionalProperties: true } }), ...standardErrors },
    },
  }

  paths['/api/auth/sessions/{id}'] = {
    delete: {
      tags: ['auth'],
      summary: 'Revoke a specific session',
      operationId: 'revokeSession',
      security: authedEither,
      parameters: [pathParam('id', 'Session id.')],
      responses: { 204: { description: 'Session revoked.' }, ...standardErrors, 404: responses.notFound() },
    },
  }

  paths['/api/auth/devices'] = {
    get: {
      tags: ['auth'],
      summary: 'List the current user\'s known devices',
      operationId: 'listDevices',
      security: authedEither,
      responses: { 200: responses.ok({ type: 'array', items: { type: 'object', additionalProperties: true } }), ...standardErrors },
    },
  }

  paths['/api/auth/devices/{id}'] = {
    delete: {
      tags: ['auth'],
      summary: 'Revoke a device + all sessions linked to it',
      operationId: 'revokeDevice',
      security: authedEither,
      parameters: [pathParam('id', 'Device id.')],
      responses: { 204: { description: 'Device revoked.' }, ...standardErrors, 404: responses.notFound() },
    },
  }

  paths['/api/auth/login-history'] = {
    get: {
      tags: ['auth'],
      summary: 'List recent sign-in events for the current user',
      operationId: 'listLoginHistory',
      security: authedEither,
      responses: { 200: responses.ok({ type: 'array', items: { type: 'object', additionalProperties: true } }), ...standardErrors },
    },
  }

  paths['/api/auth/security-events'] = {
    get: {
      tags: ['auth'],
      summary: 'List security events (suspicious sign-in, device added, password changed, …)',
      operationId: 'listSecurityEvents',
      security: authedEither,
      responses: { 200: responses.ok({ type: 'array', items: { type: 'object', additionalProperties: true } }), ...standardErrors },
    },
  }

  // ── onboarding ─────────────────────────────────────────────────────────
  paths['/api/onboarding/profile'] = {
    post: {
      tags: ['onboarding'],
      summary: 'Step 1 — set profile fields',
      operationId: 'onboardingProfile',
      security: authedEither,
      requestBody: jsonBody(OnboardingProfileBody),
      responses: { 200: responses.ok({ $ref: '#/components/schemas/User' }), ...standardErrors },
    },
  }
  paths['/api/onboarding/interests'] = {
    post: {
      tags: ['onboarding'],
      summary: 'Step 2 — set interests',
      operationId: 'onboardingInterests',
      security: authedEither,
      requestBody: jsonBody(OnboardingInterestsBody),
      responses: { 200: responses.ok({ type: 'object' }), ...standardErrors },
    },
  }
  paths['/api/onboarding/preferences'] = {
    post: {
      tags: ['onboarding'],
      summary: 'Step 3 — set discovery preferences',
      operationId: 'onboardingPreferences',
      security: authedEither,
      requestBody: jsonBody(OnboardingPreferencesBody),
      responses: { 200: responses.ok({ type: 'object' }), ...standardErrors },
    },
  }
  paths['/api/onboarding/verifications'] = {
    post: {
      tags: ['onboarding'],
      summary: 'Step 4 — queue verification services',
      operationId: 'onboardingVerifications',
      security: authedEither,
      requestBody: jsonBody(OnboardingVerificationsBody),
      responses: { 200: responses.ok({ type: 'object' }), ...standardErrors },
    },
  }
  paths['/api/onboarding/complete'] = {
    post: {
      tags: ['onboarding'],
      summary: 'Step 5 — finalise onboarding + graduate to VERIFIED_USER',
      operationId: 'onboardingComplete',
      security: authedEither,
      responses: { 200: responses.ok({ $ref: '#/components/schemas/User' }), ...standardErrors },
    },
  }

  // ── discovery + profiles + search ──────────────────────────────────────
  paths['/api/discovery'] = {
    get: {
      tags: ['discovery'],
      summary: 'AI-scored profile discovery feed',
      description: 'Returns a personalised, AI-scored list of profiles. Supports filters (city, duration, price, exclusivity, haggling), search (q), sort (nearby/verified/ai), and pagination. When `SEARCH_PROVIDER != memory` and `q` is set, delegates to the configured search provider; otherwise uses the in-process recommendation engine.',
      operationId: 'listDiscovery',
      security: authedEither,
      parameters: [
        { name: 'q', in: 'query', schema: { type: 'string' }, description: 'Full-text search query.' },
        { name: 'city', in: 'query', schema: { type: 'string' } },
        { name: 'sort', in: 'query', schema: { type: 'string', enum: ['nearby', 'verified', 'ai'] } },
        { name: 'duration', in: 'query', schema: { type: 'string', enum: ['monthly', 'yearly'] } },
        { name: 'minRating', in: 'query', schema: { type: 'number' } },
        { name: 'maxPrice', in: 'query', schema: { type: 'number' } },
        { name: 'exclusive', in: 'query', schema: { type: 'boolean' } },
        { name: 'haggling', in: 'query', schema: { type: 'boolean' } },
        { name: 'lat', in: 'query', schema: { type: 'number' } },
        { name: 'lng', in: 'query', schema: { type: 'number' } },
        { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
        { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
      ],
      responses: {
        200: responses.ok({
          type: 'object',
          properties: {
            profiles: { type: 'array', items: { $ref: '#/components/schemas/Profile' } },
            searchMeta: { type: 'object', properties: { provider: { type: 'string' }, total: { type: 'integer' }, processingTimeMs: { type: 'number' } } },
          },
        }),
        ...standardErrors,
      },
    },
  }

  paths['/api/profiles/{id}'] = {
    get: {
      tags: ['profiles'],
      summary: 'Get a single profile by id',
      operationId: 'getProfile',
      security: authedEither,
      parameters: [pathParam('id', 'Profile id.')],
      responses: {
        200: responses.ok({ $ref: '#/components/schemas/Profile' }),
        ...standardErrors, 404: responses.notFound(),
      },
    },
  }

  paths['/api/search'] = {
    get: {
      tags: ['discovery'],
      summary: 'Full-text search across profiles / users / lotteries',
      description: 'Delegates to the configured `SearchProvider` (memory, meilisearch, typesense). The `users` index requires an admin/support role.',
      operationId: 'search',
      security: authedEither,
      parameters: [
        { name: 'q', in: 'query', schema: { type: 'string' } },
        { name: 'index', in: 'query', schema: { type: 'string', enum: ['profiles', 'users', 'lotteries'], default: 'profiles' } },
        { name: 'city', in: 'query', schema: { type: 'string' } },
        { name: 'minRating', in: 'query', schema: { type: 'number' } },
        { name: 'maxPrice', in: 'query', schema: { type: 'number' } },
        { name: 'lat', in: 'query', schema: { type: 'number' } },
        { name: 'lng', in: 'query', schema: { type: 'number' } },
        { name: 'radiusKm', in: 'query', schema: { type: 'number' } },
        { name: 'sort', in: 'query', schema: { type: 'string' } },
        { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
        { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
      ],
      responses: { 200: responses.ok({ type: 'object', additionalProperties: true }), ...standardErrors },
    },
    post: {
      tags: ['admin', 'discovery'],
      summary: 'Reindex / ensure indices (admin only)',
      operationId: 'searchAdmin',
      security: authedBearer,
      requestBody: jsonBody(SearchBody),
      responses: { 200: responses.ok({ type: 'object' }), ...standardErrors, 403: responses.forbidden() },
    },
  }

  // ── applications + partnerships ────────────────────────────────────────
  paths['/api/applications'] = {
    get: {
      tags: ['applications'],
      summary: 'List applications (received + submitted)',
      operationId: 'listApplications',
      security: authedEither,
      responses: { 200: responses.ok({ type: 'array', items: { $ref: '#/components/schemas/Application' } }), ...standardErrors },
    },
    post: {
      tags: ['applications'],
      summary: 'Submit a partnership application',
      operationId: 'submitApplication',
      security: authedEither,
      requestBody: jsonBody(ApplyBody),
      responses: {
        201: responses.created({ $ref: '#/components/schemas/Application' }),
        ...standardMutatingErrors,
        422: responses.unprocessable(),
      },
    },
    patch: {
      tags: ['applications'],
      summary: 'Accept / reject / counter an application',
      operationId: 'actOnApplication',
      security: authedEither,
      requestBody: jsonBody(ApplicationActionBody),
      responses: {
        200: responses.ok({ $ref: '#/components/schemas/Application' }),
        ...standardMutatingErrors,
      },
    },
  }

  paths['/api/partnerships'] = {
    get: {
      tags: ['partnerships'],
      summary: 'List partnerships (subscribed + held)',
      operationId: 'listPartnerships',
      security: authedEither,
      parameters: [
        { name: 'role', in: 'query', schema: { type: 'string', enum: ['subscriber', 'owner', 'all'], default: 'all' } },
      ],
      responses: { 200: responses.ok({ type: 'array', items: { $ref: '#/components/schemas/Partnership' } }), ...standardErrors },
    },
  }

  // ── wallet + transactions ──────────────────────────────────────────────
  paths['/api/wallet'] = {
    get: {
      tags: ['wallet'],
      summary: 'Get the current user\'s wallet summary',
      operationId: 'getWallet',
      security: authedEither,
      responses: {
        200: responses.ok({
          type: 'object',
          properties: {
            wallet: { $ref: '#/components/schemas/Wallet' },
            config: { $ref: '#/components/schemas/AppConfig' },
          },
          required: ['wallet', 'config'],
        }),
        ...standardErrors,
      },
    },
    post: {
      tags: ['wallet', 'payments'],
      summary: 'Deposit / withdraw / transfer Twin Tokens',
      description: 'Atomic wallet operation. Deposits credit the user wallet via the configured payment provider; withdrawals reserve funds (locked) then debit on provider confirmation; transfers move tokens between two user wallets. Idempotent on `idempotencyKey`.',
      operationId: 'walletAction',
      security: authedEither,
      requestBody: jsonBody(WalletDepositBody),
      responses: {
        200: responses.ok({ $ref: '#/components/schemas/Wallet' }),
        ...standardMutatingErrors,
        422: responses.unprocessable(),
      },
    },
  }

  paths['/api/transactions'] = {
    get: {
      tags: ['payments'],
      summary: 'List wallet ledger transactions',
      operationId: 'listTransactions',
      security: authedEither,
      parameters: paginationParams,
      responses: { 200: responses.ok({ $ref: '#/components/schemas/PaginatedTransactions' }), ...standardErrors },
    },
  }

  // ── verifications + ratings ────────────────────────────────────────────
  paths['/api/verifications'] = {
    get: {
      tags: ['verifications'],
      summary: 'List the current user\'s verification badges',
      operationId: 'listVerifications',
      security: authedEither,
      responses: { 200: responses.ok({ type: 'array', items: { $ref: '#/components/schemas/Verification' } }), ...standardErrors },
    },
    post: {
      tags: ['verifications'],
      summary: 'Purchase a verification service',
      operationId: 'purchaseVerification',
      security: authedEither,
      requestBody: jsonBody(VerificationPurchaseBody),
      responses: {
        200: responses.ok({ $ref: '#/components/schemas/Verification' }),
        ...standardMutatingErrors,
        422: responses.unprocessable(),
      },
    },
  }

  paths['/api/ratings'] = {
    get: {
      tags: ['ratings'],
      summary: 'List ratings (received + given)',
      operationId: 'listRatings',
      security: authedEither,
      parameters: [
        { name: 'direction', in: 'query', schema: { type: 'string', enum: ['received', 'given', 'all'], default: 'all' } },
        { name: 'role', in: 'query', schema: { type: 'string', enum: ['subscriber', 'owner'] } },
      ],
      responses: { 200: responses.ok({ type: 'array', items: { $ref: '#/components/schemas/Rating' } }), ...standardErrors },
    },
    post: {
      tags: ['ratings'],
      summary: 'Submit a rating for a partnership',
      operationId: 'submitRating',
      security: authedEither,
      requestBody: jsonBody(RatingSubmitBody),
      responses: {
        201: responses.created({ $ref: '#/components/schemas/Rating' }),
        ...standardMutatingErrors,
      },
    },
  }

  // ── meetings ───────────────────────────────────────────────────────────
  paths['/api/meetings'] = {
    get: {
      tags: ['meetings'],
      summary: 'List meetings for the current user\'s partnerships',
      operationId: 'listMeetings',
      security: authedEither,
      responses: { 200: responses.ok({ type: 'array', items: { $ref: '#/components/schemas/Meeting' } }), ...standardErrors },
    },
    post: {
      tags: ['meetings'],
      summary: 'Submit a meeting proof',
      description: 'Records a meeting verification (BLE proximity + GPS + duration + cryptographic signature). The proof is validated by the meeting service; fraud detection runs asynchronously.',
      operationId: 'submitMeetingProof',
      security: authedEither,
      requestBody: jsonBody(MeetingCreateBody),
      responses: {
        201: responses.created({ $ref: '#/components/schemas/Meeting' }),
        ...standardMutatingErrors,
        422: responses.unprocessable(),
      },
    },
  }

  // ── swaps ──────────────────────────────────────────────────────────────
  paths['/api/swaps'] = {
    get: {
      tags: ['swaps'],
      summary: 'List swap requests (incoming + mine)',
      operationId: 'listSwaps',
      security: authedEither,
      responses: { 200: responses.ok({ type: 'array', items: { $ref: '#/components/schemas/Swap' } }), ...standardErrors },
    },
    post: {
      tags: ['swaps'],
      summary: 'Create a swap request',
      operationId: 'createSwap',
      security: authedEither,
      requestBody: jsonBody(SwapCreateBody),
      responses: { 201: responses.created({ $ref: '#/components/schemas/Swap' }), ...standardMutatingErrors },
    },
    patch: {
      tags: ['swaps'],
      summary: 'Accept / reject a swap request',
      operationId: 'actOnSwap',
      security: authedEither,
      requestBody: jsonBody(SwapActionBody),
      responses: { 200: responses.ok({ $ref: '#/components/schemas/Swap' }), ...standardMutatingErrors },
    },
  }

  // ── lotteries ──────────────────────────────────────────────────────────
  paths['/api/lotteries'] = {
    get: {
      tags: ['lotteries'],
      summary: 'List lotteries (open + drawn)',
      operationId: 'listLotteries',
      security: authedEither,
      responses: { 200: responses.ok({ type: 'array', items: { $ref: '#/components/schemas/Lottery' } }), ...standardErrors },
    },
    post: {
      tags: ['lotteries'],
      summary: 'Create a lottery',
      operationId: 'createLottery',
      security: authedEither,
      requestBody: jsonBody(LotteryCreateBody),
      responses: { 201: responses.created({ $ref: '#/components/schemas/Lottery' }), ...standardMutatingErrors },
    },
    patch: {
      tags: ['lotteries'],
      summary: 'Buy tickets for a lottery',
      operationId: 'buyLotteryTickets',
      security: authedEither,
      requestBody: jsonBody(LotteryBuyBody),
      responses: { 200: responses.ok({ $ref: '#/components/schemas/Lottery' }), ...standardMutatingErrors, 422: responses.unprocessable() },
    },
  }

  // ── chat ───────────────────────────────────────────────────────────────
  paths['/api/conversations'] = {
    get: {
      tags: ['chat'],
      summary: 'List conversations for the current user',
      operationId: 'listConversations',
      security: authedEither,
      responses: { 200: responses.ok({ type: 'array', items: { $ref: '#/components/schemas/Conversation' } }), ...standardErrors },
    },
  }

  paths['/api/messages'] = {
    get: {
      tags: ['chat'],
      summary: 'List messages in a conversation',
      operationId: 'listMessages',
      security: authedEither,
      parameters: [
        { name: 'conversationId', in: 'query', required: true, schema: { type: 'string' } },
        ...paginationParams,
      ],
      responses: { 200: responses.ok({ $ref: '#/components/schemas/PaginatedMessages' }), ...standardErrors },
    },
    post: {
      tags: ['chat'],
      summary: 'Send a message',
      description: 'Sends a chat message. A simulated reply is generated server-side ~1.2s later for demo purposes.',
      operationId: 'sendMessage',
      security: authedEither,
      requestBody: jsonBody(MessageSendBody),
      responses: { 201: responses.created({ $ref: '#/components/schemas/Message' }), ...standardMutatingErrors },
    },
  }

  // ── me + config + system ───────────────────────────────────────────────
  paths['/api/me'] = {
    get: {
      tags: ['system'],
      summary: 'Get the current user + profile + verifications',
      operationId: 'getMe',
      security: authedEither,
      responses: {
        200: responses.ok({
          type: 'object',
          properties: {
            me: { $ref: '#/components/schemas/User' },
            profile: { $ref: '#/components/schemas/Profile' },
            verifications: { type: 'array', items: { $ref: '#/components/schemas/Verification' } },
          },
          required: ['me'],
        }),
        ...standardErrors, 404: responses.notFound(),
      },
    },
  }

  paths['/api/config'] = {
    get: {
      tags: ['system'],
      summary: 'Get platform configuration (public)',
      operationId: 'getConfig',
      responses: { 200: responses.ok({ $ref: '#/components/schemas/AppConfig' }) },
    },
    patch: {
      tags: ['admin'],
      summary: 'Update platform configuration (admin only)',
      operationId: 'updateConfig',
      security: authedBearer,
      requestBody: jsonBody(ConfigPatchBody, 'Configuration fields to update.'),
      responses: { 200: responses.ok({ $ref: '#/components/schemas/AppConfig' }), ...standardErrors, 403: responses.forbidden() },
    },
  }

  paths['/api/feature-flags'] = {
    get: {
      tags: ['system'],
      summary: 'List active feature flags (public)',
      operationId: 'listFeatureFlags',
      responses: { 200: responses.ok({ type: 'array', items: { type: 'object', additionalProperties: true } }) },
    },
  }

  paths['/api/health'] = {
    get: {
      tags: ['system'],
      summary: 'Liveness probe (always 200)',
      operationId: 'health',
      responses: { 200: responses.ok({ type: 'object', properties: { ok: { type: 'boolean' } } }) },
    },
  }

  paths['/api/readiness'] = {
    get: {
      tags: ['system'],
      summary: 'Readiness probe — checks DB + Redis + provider connectivity',
      operationId: 'readiness',
      responses: {
        200: responses.ok({ type: 'object', properties: { ok: { type: 'boolean' }, checks: { type: 'object', additionalProperties: true } } }),
        503: makeProblemResponse(503, 'Service Unavailable', 'One or more readiness checks failed.'),
      },
    },
  }

  paths['/api/metrics'] = {
    get: {
      tags: ['system'],
      summary: 'Prometheus scrape endpoint',
      description: 'Exposes the Prometheus text-format metrics registry. Unauthenticated by design — restrict at the network layer.',
      operationId: 'metrics',
      responses: {
        200: {
          description: 'Prometheus exposition format.',
          content: { 'text/plain; version=0.0.4': { schema: { type: 'string' } } },
        },
      },
    },
  }

  paths['/api/media/upload'] = {
    post: {
      tags: ['system'],
      summary: 'Upload a media file (avatar, photo, video)',
      operationId: 'uploadMedia',
      security: authedEither,
      requestBody: {
        description: 'multipart/form-data with a single `file` field.',
        required: true,
        content: { 'multipart/form-data': { schema: MediaUploadFormSchema } },
      },
      responses: {
        201: responses.created({ type: 'object', properties: { url: { type: 'string' }, key: { type: 'string' } } }),
        ...standardErrors, 413: makeProblemResponse(413, 'Payload Too Large', 'File exceeds the maximum allowed size.'),
      },
    },
  }

  // ── admin ──────────────────────────────────────────────────────────────
  const adminOps = (extra?: Partial<OperationObject>): Partial<OperationObject> => ({
    security: authedBearer,
    ...extra,
  })

  paths['/api/admin/overview'] = {
    get: {
      tags: ['admin'],
      summary: 'Platform KPIs (admin only)',
      operationId: 'adminOverview',
      ...adminOps(),
      responses: { 200: responses.ok({ type: 'object', additionalProperties: true }), ...standardErrors, 403: responses.forbidden() },
    },
  }

  paths['/api/admin/users'] = {
    get: {
      tags: ['admin'],
      summary: 'List / search users',
      operationId: 'adminListUsers',
      ...adminOps({
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string' } },
          { name: 'role', in: 'query', schema: { type: 'string' } },
          { name: 'status', in: 'query', schema: { type: 'string' } },
          ...paginationParams,
        ],
      }),
      responses: { 200: responses.ok({ $ref: '#/components/schemas/PaginatedUsers' }), ...standardErrors, 403: responses.forbidden() },
    },
    patch: {
      tags: ['admin'],
      summary: 'Suspend / reactivate / change-role a user',
      operationId: 'adminUserAction',
      ...adminOps(),
      requestBody: jsonBody(AdminUserActionBody),
      responses: { 200: responses.ok({ $ref: '#/components/schemas/User' }), ...standardMutatingErrors, 403: responses.forbidden() },
    },
  }

  paths['/api/admin/partnerships'] = {
    get: {
      tags: ['admin'],
      summary: 'List all partnerships (admin)',
      operationId: 'adminListPartnerships',
      ...adminOps({
        parameters: [
          { name: 'state', in: 'query', schema: { type: 'string' } },
          ...paginationParams,
        ],
      }),
      responses: { 200: responses.ok({ $ref: '#/components/schemas/PaginatedPartnerships' }), ...standardErrors, 403: responses.forbidden() },
    },
  }

  paths['/api/admin/applications'] = {
    get: {
      tags: ['admin'],
      summary: 'List all applications (admin)',
      operationId: 'adminListApplications',
      ...adminOps({ parameters: paginationParams }),
      responses: { 200: responses.ok({ $ref: '#/components/schemas/PaginatedApplications' }), ...standardErrors, 403: responses.forbidden() },
    },
  }

  paths['/api/admin/wallets'] = {
    get: {
      tags: ['admin'],
      summary: 'List all wallets (admin)',
      operationId: 'adminListWallets',
      ...adminOps({ parameters: paginationParams }),
      responses: { 200: responses.ok({ type: 'array', items: { type: 'object', additionalProperties: true } }), ...standardErrors, 403: responses.forbidden() },
    },
  }

  paths['/api/admin/withdrawals'] = {
    get: {
      tags: ['admin'],
      summary: 'List pending withdrawals (admin)',
      operationId: 'adminListWithdrawals',
      ...adminOps({ parameters: paginationParams }),
      responses: { 200: responses.ok({ type: 'array', items: { type: 'object', additionalProperties: true } }), ...standardErrors, 403: responses.forbidden() },
    },
    patch: {
      tags: ['admin'],
      summary: 'Approve / reject / mark-paid a withdrawal',
      operationId: 'adminWithdrawalAction',
      ...adminOps(),
      requestBody: jsonBody(AdminWithdrawalActionBody),
      responses: { 200: responses.ok({ type: 'object', additionalProperties: true }), ...standardMutatingErrors, 403: responses.forbidden() },
    },
  }

  paths['/api/admin/verifications'] = {
    get: {
      tags: ['admin'],
      summary: 'List verification requests (admin)',
      operationId: 'adminListVerifications',
      ...adminOps({ parameters: paginationParams }),
      responses: { 200: responses.ok({ type: 'array', items: { type: 'object', additionalProperties: true } }), ...standardErrors, 403: responses.forbidden() },
    },
    patch: {
      tags: ['admin'],
      summary: 'Approve / reject a verification request',
      operationId: 'adminVerificationAction',
      ...adminOps(),
      requestBody: jsonBody({
        type: 'object',
        properties: { id: { type: 'string' }, action: { type: 'string', enum: ['approve', 'reject'] } },
        required: ['id', 'action'],
      }),
      responses: { 200: responses.ok({ type: 'object', additionalProperties: true }), ...standardMutatingErrors, 403: responses.forbidden() },
    },
  }

  paths['/api/admin/meetings'] = {
    get: {
      tags: ['admin'],
      summary: 'List meetings (admin)',
      operationId: 'adminListMeetings',
      ...adminOps({ parameters: paginationParams }),
      responses: { 200: responses.ok({ $ref: '#/components/schemas/PaginatedMeetings' }), ...standardErrors, 403: responses.forbidden() },
    },
  }

  paths['/api/admin/lotteries'] = {
    post: {
      tags: ['admin'],
      summary: 'Force-draw a lottery (admin)',
      operationId: 'adminDrawLottery',
      ...adminOps(),
      requestBody: jsonBody({ type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }),
      responses: { 200: responses.ok({ $ref: '#/components/schemas/Lottery' }), ...standardMutatingErrors, 403: responses.forbidden() },
    },
  }

  paths['/api/admin/audit'] = {
    get: {
      tags: ['admin'],
      summary: 'List audit log entries (admin)',
      operationId: 'adminListAudit',
      ...adminOps({
        parameters: [
          { name: 'action', in: 'query', schema: { type: 'string' } },
          { name: 'actorId', in: 'query', schema: { type: 'string' } },
          { name: 'entityType', in: 'query', schema: { type: 'string' } },
          ...paginationParams,
        ],
      }),
      responses: { 200: responses.ok({ type: 'array', items: { type: 'object', additionalProperties: true } }), ...standardErrors, 403: responses.forbidden() },
    },
  }

  paths['/api/admin/queue'] = {
    get: {
      tags: ['admin'],
      summary: 'Background worker queue stats + DLQ (admin)',
      operationId: 'adminQueueStats',
      ...adminOps(),
      responses: { 200: responses.ok({ type: 'object', additionalProperties: true }), ...standardErrors, 403: responses.forbidden() },
    },
    post: {
      tags: ['admin'],
      summary: 'Requeue a DLQ job',
      operationId: 'adminRequeueJob',
      ...adminOps(),
      requestBody: jsonBody({ type: 'object', properties: { jobId: { type: 'string' } }, required: ['jobId'] }),
      responses: { 200: responses.ok({ type: 'object', additionalProperties: true }), ...standardMutatingErrors, 403: responses.forbidden() },
    },
    delete: {
      tags: ['admin'],
      summary: 'Cancel a queued job',
      operationId: 'adminCancelJob',
      ...adminOps(),
      parameters: [{ name: 'jobId', in: 'query', required: true, schema: { type: 'string' } }],
      responses: { 204: { description: 'Job cancelled.' }, ...standardErrors, 403: responses.forbidden() },
    },
  }

  paths['/api/admin/policies'] = {
    get: {
      tags: ['admin'],
      summary: 'List access-control policies (admin)',
      operationId: 'adminListPolicies',
      ...adminOps(),
      responses: { 200: responses.ok({ type: 'array', items: { type: 'object', additionalProperties: true } }), ...standardErrors, 403: responses.forbidden() },
    },
    post: {
      tags: ['admin'],
      summary: 'Create a policy (admin)',
      operationId: 'adminCreatePolicy',
      ...adminOps(),
      requestBody: jsonBody(AdminPolicyBody),
      responses: { 201: responses.created({ type: 'object', additionalProperties: true }), ...standardMutatingErrors, 403: responses.forbidden() },
    },
  }

  paths['/api/admin/policies/{id}'] = {
    get: {
      tags: ['admin'],
      summary: 'Get a policy by id (admin)',
      operationId: 'adminGetPolicy',
      ...adminOps(),
      parameters: [pathParam('id', 'Policy id.')],
      responses: { 200: responses.ok({ type: 'object', additionalProperties: true }), ...standardErrors, 404: responses.notFound(), 403: responses.forbidden() },
    },
    patch: {
      tags: ['admin'],
      summary: 'Update a policy (admin)',
      operationId: 'adminUpdatePolicy',
      ...adminOps(),
      parameters: [pathParam('id', 'Policy id.')],
      requestBody: jsonBody(AdminPolicyBody, 'Fields to update.'),
      responses: { 200: responses.ok({ type: 'object', additionalProperties: true }), ...standardMutatingErrors, 403: responses.forbidden() },
    },
    delete: {
      tags: ['admin'],
      summary: 'Delete a policy (admin)',
      operationId: 'adminDeletePolicy',
      ...adminOps(),
      parameters: [pathParam('id', 'Policy id.')],
      responses: { 204: { description: 'Policy deleted.' }, ...standardErrors, 404: responses.notFound(), 403: responses.forbidden() },
    },
  }

  paths['/api/admin/policies/{id}/overrides'] = {
    post: {
      tags: ['admin'],
      summary: 'Add a per-user override to a policy (admin)',
      operationId: 'adminAddPolicyOverride',
      ...adminOps(),
      parameters: [pathParam('id', 'Policy id.')],
      requestBody: jsonBody({ type: 'object', properties: { userId: { type: 'string' }, effect: { type: 'string', enum: ['allow', 'deny'] } }, required: ['userId', 'effect'] }),
      responses: { 201: responses.created({ type: 'object', additionalProperties: true }), ...standardMutatingErrors, 403: responses.forbidden() },
    },
  }

  paths['/api/admin/feature-flags'] = {
    get: {
      tags: ['admin'],
      summary: 'List feature flags (admin)',
      operationId: 'adminListFeatureFlags',
      ...adminOps(),
      responses: { 200: responses.ok({ type: 'array', items: { type: 'object', additionalProperties: true } }), ...standardErrors, 403: responses.forbidden() },
    },
    post: {
      tags: ['admin'],
      summary: 'Create a feature flag (admin)',
      operationId: 'adminCreateFeatureFlag',
      ...adminOps(),
      requestBody: jsonBody(FeatureFlagBody),
      responses: { 201: responses.created({ type: 'object', additionalProperties: true }), ...standardMutatingErrors, 403: responses.forbidden() },
    },
    patch: {
      tags: ['admin'],
      summary: 'Update a feature flag (admin)',
      operationId: 'adminUpdateFeatureFlag',
      ...adminOps(),
      requestBody: jsonBody(FeatureFlagBody),
      responses: { 200: responses.ok({ type: 'object', additionalProperties: true }), ...standardMutatingErrors, 403: responses.forbidden() },
    },
  }

  // ── webhooks ───────────────────────────────────────────────────────────
  paths['/api/webhooks/payswap'] = {
    post: {
      tags: ['webhooks'],
      summary: 'Receive a PaySwap webhook event',
      description: 'Verifies the `X-PaySwap-Signature` HMAC-SHA256 header, then dispatches the typed event to the appropriate handler. Idempotent on the event `id` (== externalId). Returns 200 on success or duplicate; 500 on handler failure (so PaySwap retries).',
      operationId: 'payswapWebhook',
      security: [{ webhookSignature: [] }],
      requestBody: jsonBody({ $ref: '#/components/schemas/PaySwapWebhookEvent' }, 'Raw request body — signed by PaySwap with HMAC-SHA256.'),
      responses: {
        200: responses.ok({ type: 'object', properties: { ok: { type: 'boolean' }, duplicate: { type: 'boolean' }, eventId: { type: 'string' }, requestId: { type: 'string' } } }),
        401: responses.unauthorized(),
        413: makeProblemResponse(413, 'Payload Too Large', 'Body exceeds 64KB.'),
        500: responses.internal(),
      },
    },
    get: {
      tags: ['webhooks'],
      summary: 'Health probe for the webhook receiver',
      operationId: 'payswapWebhookHealth',
      responses: { 200: responses.ok({ type: 'object', properties: { ok: { type: 'boolean' }, provider: { type: 'string' } } }) },
    },
  }

  return paths
}
