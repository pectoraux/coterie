/**
 * Typed Data-Transfer-Objects + Prisma→DTO mappers.
 *
 * Centralizing the response shaping here means every API route returns a
 * consistent JSON shape regardless of which Prisma relations happen to be
 * loaded. Field names are kept compatible with the existing UI (e.g.
 * `Partnership.pricePaid` is mapped from `pricePerCycle`, `status` is mapped
 * from the internal `state` enum, `Meeting.status` collapses the granular
 * state machine into the legacy union).
 *
 * The mapper inputs are typed loosely (the Prisma entity + whatever relations
 * the caller loaded). This avoids forcing every caller to load a specific
 * include-set just to satisfy the type system; the mappers defensively
 * default missing relations to `null` / `[]`.
 *
 * Server-only. No routes. No tests.
 */

// ─────────────────────────────────────────────────────────────────────────────
// PaginatedResult
// ─────────────────────────────────────────────────────────────────────────────

export interface PaginatedResult<T> {
  items: T[]
  nextCursor: string | null
  total: number
}

// ─────────────────────────────────────────────────────────────────────────────
// ProfileDTO
// ─────────────────────────────────────────────────────────────────────────────

export interface ProfileOwnerDTO {
  id: string
  name: string
  handle: string
  avatarUrl: string | null
  verifications: VerificationDTO[]
}

export interface ProfileDTO {
  id: string
  ownerId: string
  owner: ProfileOwnerDTO
  tagline: string
  description: string
  city: string
  lat: number
  lng: number
  distanceKm: number
  monthlyPrice: number
  yearlyPrice: number
  maxPartners: number
  activePartners: number
  slotsRemaining: number
  minDuration: 'monthly' | 'yearly'
  hagglingEnabled: boolean
  exclusivityOpen: boolean
  ratingAvg: number
  ratingCount: number
  responseRate: number
  aiScore: number
  matchReasons: string[]
}

/** Map a Prisma Profile (+ owner + verifications + optional aiScore/matchReasons) to ProfileDTO. */
export function toProfileDTO(p: {
  id: string
  ownerId: string
  tagline: string
  description: string
  city: string
  lat: number
  lng: number
  monthlyPrice: number
  yearlyPrice: number
  maxPartners: number
  activePartners: number
  minDuration: string
  hagglingEnabled: boolean
  exclusivityOpen: boolean
  ratingAvg: number
  ratingCount: number
  responseRate: number
  owner?: {
    id: string
    name: string
    handle: string
    avatarUrl: string | null
    verifications?: Array<Parameters<typeof toVerificationDTO>[0]>
  } | null
  verifications?: Array<Parameters<typeof toVerificationDTO>[0]>
  distanceKm?: number
  aiScore?: number
  matchReasons?: string[]
}): ProfileDTO {
  const owner = p.owner ?? null
  const verifications =
    p.verifications ?? owner?.verifications ?? []
  return {
    id: p.id,
    ownerId: p.ownerId,
    owner: {
      id: owner?.id ?? p.ownerId,
      name: owner?.name ?? '',
      handle: owner?.handle ?? '',
      avatarUrl: owner?.avatarUrl ?? null,
      verifications: verifications.map(toVerificationDTO),
    },
    tagline: p.tagline,
    description: p.description,
    city: p.city,
    lat: p.lat,
    lng: p.lng,
    distanceKm: p.distanceKm ?? 0,
    monthlyPrice: p.monthlyPrice,
    yearlyPrice: p.yearlyPrice,
    maxPartners: p.maxPartners,
    activePartners: p.activePartners,
    slotsRemaining: Math.max(0, p.maxPartners - p.activePartners),
    minDuration: (p.minDuration === 'yearly' ? 'yearly' : 'monthly') as 'monthly' | 'yearly',
    hagglingEnabled: p.hagglingEnabled,
    exclusivityOpen: p.exclusivityOpen,
    ratingAvg: p.ratingAvg,
    ratingCount: p.ratingCount,
    responseRate: p.responseRate,
    aiScore: p.aiScore ?? 0,
    matchReasons: p.matchReasons ?? [],
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// VerificationDTO
// ─────────────────────────────────────────────────────────────────────────────

export type VerificationCategoryDTO =
  | 'std'
  | 'height'
  | 'weight'
  | 'photography'
  | 'video'
  | 'appearance'

export type VerificationStatusDTO =
  | 'pending'
  | 'verified'
  | 'expired'
  | 'rejected'

export interface VerificationDTO {
  category: VerificationCategoryDTO
  status: VerificationStatusDTO
  value: string | null
  provider: string | null
  issuedAt: string | null
  expiresAt: string | null
}

export function toVerificationDTO(v: {
  category: string
  status: string
  value?: string | null
  provider?: string | null
  issuedAt?: Date | null
  expiresAt?: Date | null
}): VerificationDTO {
  return {
    category: v.category as VerificationCategoryDTO,
    status: (['pending', 'verified', 'expired', 'rejected'].includes(v.status)
      ? v.status
      : 'pending') as VerificationStatusDTO,
    value: v.value ?? null,
    provider: v.provider ?? null,
    issuedAt: v.issuedAt ? v.issuedAt.toISOString() : null,
    expiresAt: v.expiresAt ? v.expiresAt.toISOString() : null,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ApplicationDTO
// ─────────────────────────────────────────────────────────────────────────────

export type ApplicationStatusDTO =
  | 'pending'
  | 'accepted'
  | 'rejected'
  | 'countered'

export interface ApplicationDTO {
  id: string
  profileId: string
  applicantId: string
  applicant: {
    id: string
    name: string
    handle: string
    avatarUrl: string | null
    ratingAvg: number
  }
  profile?: {
    id: string
    tagline: string
    ownerId: string
    owner: { name: string; avatarUrl: string | null }
  } | null
  duration: 'monthly' | 'yearly'
  slotsRequested: number
  exclusiveAll: boolean
  offeredPrice: number | null
  message: string | null
  status: ApplicationStatusDTO
  awardedSlots: number | null
  counterPrice: number | null
  createdAt: string
}

/** Map the internal Application.state enum to the legacy UI status union. */
export function applicationStateToStatus(state: string): ApplicationStatusDTO {
  switch (state) {
    case 'accepted':
      return 'accepted'
    case 'rejected':
    case 'expired':
    case 'cancelled':
      return 'rejected'
    case 'negotiating':
      return 'countered'
    case 'submitted':
    case 'draft':
    default:
      return 'pending'
  }
}

export function toApplicationDTO(a: {
  id: string
  profileId: string
  applicantId: string
  state: string
  duration: string
  slotsRequested: number
  exclusiveAll: boolean
  offeredPrice?: number | null
  message?: string | null
  awardedSlots?: number | null
  createdAt: Date
  applicant?: {
    id: string
    name: string
    handle: string
    avatarUrl: string | null
    ratingAvg?: number
  } | null
  profile?: {
    id: string
    tagline: string
    ownerId: string
    owner?: { name: string; avatarUrl: string | null } | null
  } | null
  counters?: Array<{ amount: number; by: string; createdAt: Date }>
}): ApplicationDTO {
  // Derive counterPrice from the latest owner-side CounterOffer.
  const ownerCounters = (a.counters ?? []).filter((c) => c.by === 'owner')
  const latestCounter = ownerCounters.sort(
    (x, y) => y.createdAt.getTime() - x.createdAt.getTime(),
  )[0]
  return {
    id: a.id,
    profileId: a.profileId,
    applicantId: a.applicantId,
    applicant: {
      id: a.applicant?.id ?? a.applicantId,
      name: a.applicant?.name ?? '',
      handle: a.applicant?.handle ?? '',
      avatarUrl: a.applicant?.avatarUrl ?? null,
      ratingAvg: a.applicant?.ratingAvg ?? 0,
    },
    profile: a.profile
      ? {
          id: a.profile.id,
          tagline: a.profile.tagline,
          ownerId: a.profile.ownerId,
          owner: {
            name: a.profile.owner?.name ?? '',
            avatarUrl: a.profile.owner?.avatarUrl ?? null,
          },
        }
      : null,
    duration: (a.duration === 'yearly' ? 'yearly' : 'monthly') as 'monthly' | 'yearly',
    slotsRequested: a.slotsRequested,
    exclusiveAll: a.exclusiveAll,
    offeredPrice: a.offeredPrice ?? null,
    message: a.message ?? null,
    status: applicationStateToStatus(a.state),
    awardedSlots: a.awardedSlots ?? null,
    counterPrice: latestCounter ? latestCounter.amount : null,
    createdAt: a.createdAt.toISOString(),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// PartnershipDTO
// ─────────────────────────────────────────────────────────────────────────────

export interface PartnershipDTO {
  id: string
  profileId: string
  profile: { id: string; tagline: string; monthlyPrice: number; yearlyPrice: number }
  ownerId: string
  owner: { id: string; name: string; handle: string; avatarUrl: string | null }
  holderId: string
  holder: { id: string; name: string; handle: string; avatarUrl: string | null }
  duration: 'monthly' | 'yearly'
  slots: number
  /** UI-compatible alias of `pricePerCycle`. */
  pricePaid: number
  /** Internal state machine value (new field). */
  status: string
  startDate: string
  endDate: string
  active: boolean
  meetingsThisMonth: number
  ratingGiven: number | null
  role?: 'subscriber' | 'owner'
}

export function toPartnershipDTO(
  p: {
    id: string
    profileId: string
    ownerId: string
    holderId: string
    state: string
    duration: string
    slots: number
    pricePerCycle: number
    startDate: Date
    endDate: Date
    active: boolean
    meetingsThisMonth: number
    ratingGiven?: number | null
    profile?: {
      id: string
      tagline: string
      monthlyPrice: number
      yearlyPrice: number
    } | null
    owner?: { id: string; name: string; handle: string; avatarUrl: string | null } | null
    holder?: { id: string; name: string; handle: string; avatarUrl: string | null } | null
  },
  opts?: { role?: 'subscriber' | 'owner' },
): PartnershipDTO {
  return {
    id: p.id,
    profileId: p.profileId,
    profile: {
      id: p.profile?.id ?? p.profileId,
      tagline: p.profile?.tagline ?? '',
      monthlyPrice: p.profile?.monthlyPrice ?? 0,
      yearlyPrice: p.profile?.yearlyPrice ?? 0,
    },
    ownerId: p.ownerId,
    owner: {
      id: p.owner?.id ?? p.ownerId,
      name: p.owner?.name ?? '',
      handle: p.owner?.handle ?? '',
      avatarUrl: p.owner?.avatarUrl ?? null,
    },
    holderId: p.holderId,
    holder: {
      id: p.holder?.id ?? p.holderId,
      name: p.holder?.name ?? '',
      handle: p.holder?.handle ?? '',
      avatarUrl: p.holder?.avatarUrl ?? null,
    },
    duration: (p.duration === 'yearly' ? 'yearly' : 'monthly') as 'monthly' | 'yearly',
    slots: p.slots,
    pricePaid: p.pricePerCycle,
    status: p.state,
    startDate: p.startDate.toISOString(),
    endDate: p.endDate.toISOString(),
    active: p.active,
    meetingsThisMonth: p.meetingsThisMonth,
    ratingGiven: p.ratingGiven ?? null,
    ...(opts?.role ? { role: opts.role } : {}),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// WalletDTO
// ─────────────────────────────────────────────────────────────────────────────

export interface WalletDTO {
  balance: number
  currency: string
  walletAddress: string
  pendingPayout: number
  lockedReserve: number
}

export function toWalletDTO(opts: {
  balance: number
  currency: string
  walletAddress?: string | null
  pendingPayout?: number
  lockedReserve?: number
}): WalletDTO {
  return {
    balance: opts.balance,
    currency: opts.currency,
    walletAddress: opts.walletAddress ?? '',
    pendingPayout: opts.pendingPayout ?? 0,
    lockedReserve: opts.lockedReserve ?? 0,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// TransactionDTO
// ─────────────────────────────────────────────────────────────────────────────

export type TransactionTypeDTO =
  | 'deposit'
  | 'withdraw'
  | 'subscription'
  | 'upkeep'
  | 'payout'
  | 'fee'
  | 'reserve'
  | 'escrow'
  | 'refund'

export interface TransactionDTO {
  id: string
  type: TransactionTypeDTO
  amount: number
  currency: string
  status: string
  description: string | null
  intentId: string | null
  blockchainHash: string | null
  createdAt: string
}

export function toTransactionDTO(t: {
  id: string
  type: string
  amount: number
  currency: string
  status: string
  description?: string | null
  intentId?: string | null
  blockchainHash?: string | null
  createdAt: Date
}): TransactionDTO {
  return {
    id: t.id,
    type: t.type as TransactionTypeDTO,
    amount: t.amount,
    currency: t.currency,
    status: t.status,
    description: t.description ?? null,
    intentId: t.intentId ?? null,
    blockchainHash: t.blockchainHash ?? null,
    createdAt: t.createdAt.toISOString(),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// RatingDTO
// ─────────────────────────────────────────────────────────────────────────────

export interface RatingDTO {
  id: string
  profileId: string | null
  role: 'subscriber' | 'owner'
  month: string
  average: number
  politeness?: number | null
  honesty?: number | null
  reliability?: number | null
  commitments?: number | null
  authenticity?: number | null
  communication?: number | null
  appointments?: number | null
  matching?: number | null
  comment?: string | null
  counterparty: { id: string; name: string; avatarUrl: string | null }
  createdAt: string
}

export function toRatingDTO(
  r: {
    id: string
    profileId: string | null
    raterId: string
    rateeId: string
    role: string
    month: string
    average: number
    politeness?: number | null
    honesty?: number | null
    reliability?: number | null
    commitments?: number | null
    authenticity?: number | null
    communication?: number | null
    appointments?: number | null
    matching?: number | null
    comment?: string | null
    createdAt: Date
  },
  counterparty: { id: string; name: string; avatarUrl: string | null },
): RatingDTO {
  return {
    id: r.id,
    profileId: r.profileId,
    role: (r.role === 'owner' ? 'owner' : 'subscriber') as 'subscriber' | 'owner',
    month: r.month,
    average: r.average,
    politeness: r.politeness ?? null,
    honesty: r.honesty ?? null,
    reliability: r.reliability ?? null,
    commitments: r.commitments ?? null,
    authenticity: r.authenticity ?? null,
    communication: r.communication ?? null,
    appointments: r.appointments ?? null,
    matching: r.matching ?? null,
    comment: r.comment ?? null,
    counterparty,
    createdAt: r.createdAt.toISOString(),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// MeetingDTO
// ─────────────────────────────────────────────────────────────────────────────

export type MeetingStatusDTO =
  | 'pending'
  | 'in_progress'
  | 'verified'
  | 'failed'
  | 'synced'

export interface MeetingDTO {
  id: string
  partnershipId: string | null
  initiatorId: string
  initiator: { id: string; name: string; avatarUrl: string | null }
  receiverId: string
  receiver: { id: string; name: string; avatarUrl: string | null }
  status: MeetingStatusDTO
  distanceM: number | null
  durationSec: number | null
  signature: string | null
  verifiedAt: string | null
  syncedAt: string | null
  createdAt: string
}

/** Collapse the granular Meeting.state machine into the legacy UI union. */
export function meetingStateToStatus(state: string): MeetingStatusDTO {
  switch (state) {
    case 'verified':
      return 'verified'
    case 'failed':
    case 'expired':
      return 'failed'
    case 'syncing':
    case 'synced':
      return 'synced'
    case 'handshaking':
    case 'measuring':
    case 'pending':
    default:
      return 'pending'
  }
}

export function toMeetingDTO(m: {
  id: string
  partnershipId: string | null
  initiatorId: string
  receiverId: string
  state: string
  distanceM?: number | null
  durationSec?: number | null
  signature?: string | null
  verifiedAt?: Date | null
  syncedAt?: Date | null
  createdAt: Date
  initiator?: { id: string; name: string; avatarUrl: string | null } | null
  receiver?: { id: string; name: string; avatarUrl: string | null } | null
}): MeetingDTO {
  return {
    id: m.id,
    partnershipId: m.partnershipId,
    initiatorId: m.initiatorId,
    initiator: {
      id: m.initiator?.id ?? m.initiatorId,
      name: m.initiator?.name ?? '',
      avatarUrl: m.initiator?.avatarUrl ?? null,
    },
    receiverId: m.receiverId,
    receiver: {
      id: m.receiver?.id ?? m.receiverId,
      name: m.receiver?.name ?? '',
      avatarUrl: m.receiver?.avatarUrl ?? null,
    },
    status: meetingStateToStatus(m.state),
    distanceM: m.distanceM ?? null,
    durationSec: m.durationSec ?? null,
    signature: m.signature ?? null,
    verifiedAt: m.verifiedAt ? m.verifiedAt.toISOString() : null,
    syncedAt: m.syncedAt ? m.syncedAt.toISOString() : null,
    createdAt: m.createdAt.toISOString(),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SwapDTO
// ─────────────────────────────────────────────────────────────────────────────

export type SwapStatusDTO = 'pending' | 'accepted' | 'rejected'

export interface SwapDTO {
  id: string
  market: 'subscriber' | 'owner'
  mode: 'temporary' | 'permanent'
  requesterId: string
  requester: { id: string; name: string; avatarUrl: string | null }
  offererId: string
  offerer: { id: string; name: string; avatarUrl: string | null }
  requestProfileId: string | null
  offerProfileId: string | null
  status: SwapStatusDTO
  effectiveAt: string | null
  createdAt: string
  isMine?: boolean
}

export function swapStateToStatus(state: string): SwapStatusDTO {
  switch (state) {
    case 'accepted':
    case 'effective':
      return 'accepted'
    case 'rejected':
    case 'expired':
    case 'cancelled':
      return 'rejected'
    case 'pending':
    default:
      return 'pending'
  }
}

export function toSwapDTO(
  s: {
    id: string
    market: string
    mode: string
    requesterId: string
    offererId: string
    requestProfileId: string | null
    offerProfileId: string | null
    state: string
    effectiveAt?: Date | null
    createdAt: Date
    requester?: { id: string; name: string; avatarUrl: string | null } | null
    offerer?: { id: string; name: string; avatarUrl: string | null } | null
  },
  opts?: { isMine?: boolean },
): SwapDTO {
  return {
    id: s.id,
    market: (s.market === 'owner' ? 'owner' : 'subscriber') as 'subscriber' | 'owner',
    mode: (s.mode === 'permanent' ? 'permanent' : 'temporary') as 'temporary' | 'permanent',
    requesterId: s.requesterId,
    requester: {
      id: s.requester?.id ?? s.requesterId,
      name: s.requester?.name ?? '',
      avatarUrl: s.requester?.avatarUrl ?? null,
    },
    offererId: s.offererId,
    offerer: {
      id: s.offerer?.id ?? s.offererId,
      name: s.offerer?.name ?? '',
      avatarUrl: s.offerer?.avatarUrl ?? null,
    },
    requestProfileId: s.requestProfileId,
    offerProfileId: s.offerProfileId,
    status: swapStateToStatus(s.state),
    effectiveAt: s.effectiveAt ? s.effectiveAt.toISOString() : null,
    createdAt: s.createdAt.toISOString(),
    ...(opts?.isMine !== undefined ? { isMine: opts.isMine } : {}),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// LotteryDTO
// ─────────────────────────────────────────────────────────────────────────────

export type LotteryStatusDTO = 'open' | 'drawing' | 'completed'

export interface LotteryDTO {
  id: string
  creatorId: string
  creator: { id: string; name: string; avatarUrl: string | null }
  targetProfileId: string | null
  targetProfile: {
    id: string
    tagline: string
    owner: { name: string; avatarUrl: string | null }
  } | null
  title: string
  description: string
  ticketPrice: number
  maxTickets: number
  ticketsSold: number
  targetDuration: 'monthly' | 'yearly'
  targetSlots: number
  status: LotteryStatusDTO
  drawAt: string
  winnerId: string | null
  myTickets: number
  createdAt: string
}

export function lotteryStateToStatus(state: string): LotteryStatusDTO {
  switch (state) {
    case 'drawing':
      return 'drawing'
    case 'completed':
    case 'cancelled':
      return 'completed'
    case 'open':
    default:
      return 'open'
  }
}

export function toLotteryDTO(
  l: {
    id: string
    creatorId: string
    targetProfileId: string | null
    title: string
    description: string
    ticketPrice: number
    maxTickets: number
    ticketsSold: number
    targetDuration: string
    targetSlots: number
    state: string
    drawAt: Date
    winnerId: string | null
    createdAt: Date
    creator?: { id: string; name: string; avatarUrl: string | null } | null
    targetProfile?: {
      id: string
      tagline: string
      owner?: { name: string; avatarUrl: string | null } | null
    } | null
  },
  opts?: { myTickets?: number },
): LotteryDTO {
  return {
    id: l.id,
    creatorId: l.creatorId,
    creator: {
      id: l.creator?.id ?? l.creatorId,
      name: l.creator?.name ?? '',
      avatarUrl: l.creator?.avatarUrl ?? null,
    },
    targetProfileId: l.targetProfileId,
    targetProfile: l.targetProfile
      ? {
          id: l.targetProfile.id,
          tagline: l.targetProfile.tagline,
          owner: {
            name: l.targetProfile.owner?.name ?? '',
            avatarUrl: l.targetProfile.owner?.avatarUrl ?? null,
          },
        }
      : null,
    title: l.title,
    description: l.description,
    ticketPrice: l.ticketPrice,
    maxTickets: l.maxTickets,
    ticketsSold: l.ticketsSold,
    targetDuration: (l.targetDuration === 'yearly' ? 'yearly' : 'monthly') as 'monthly' | 'yearly',
    targetSlots: l.targetSlots,
    status: lotteryStateToStatus(l.state),
    drawAt: l.drawAt.toISOString(),
    winnerId: l.winnerId,
    myTickets: opts?.myTickets ?? 0,
    createdAt: l.createdAt.toISOString(),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// MessageDTO
// ─────────────────────────────────────────────────────────────────────────────

export interface MessageDTO {
  id: string
  conversationId: string
  senderId: string
  body: string
  kind: 'text' | 'photo' | 'video' | 'voice' | 'video_call'
  createdAt: string
  mine: boolean
}

export function toMessageDTO(
  m: {
    id: string
    conversationId: string
    senderId: string
    body: string
    kind: string
    createdAt: Date
  },
  currentUserId: string,
): MessageDTO {
  return {
    id: m.id,
    conversationId: m.conversationId,
    senderId: m.senderId,
    body: m.body,
    kind: (['text', 'photo', 'video', 'voice', 'video_call'].includes(m.kind)
      ? m.kind
      : 'text') as MessageDTO['kind'],
    createdAt: m.createdAt.toISOString(),
    mine: m.senderId === currentUserId,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// NotificationDTO
// ─────────────────────────────────────────────────────────────────────────────

export interface NotificationDTO {
  id: string
  channel: string
  type: string
  title: string
  body: string
  data: Record<string, unknown> | null
  readAt: string | null
  sentAt: string | null
  state: string
  createdAt: string
}

export function toNotificationDTO(n: {
  id: string
  channel: string
  type: string
  title: string
  body: string
  data?: string | null
  readAt?: Date | null
  sentAt?: Date | null
  state: string
  createdAt: Date
}): NotificationDTO {
  let parsed: Record<string, unknown> | null = null
  if (n.data) {
    try {
      parsed = JSON.parse(n.data) as Record<string, unknown>
    } catch {
      parsed = null
    }
  }
  return {
    id: n.id,
    channel: n.channel,
    type: n.type,
    title: n.title,
    body: n.body,
    data: parsed,
    readAt: n.readAt ? n.readAt.toISOString() : null,
    sentAt: n.sentAt ? n.sentAt.toISOString() : null,
    state: n.state,
    createdAt: n.createdAt.toISOString(),
  }
}
