// Shared domain types for Coterie

export type VerificationCategory =
  | 'std'
  | 'height'
  | 'weight'
  | 'photography'
  | 'video'
  | 'appearance'

export type VerificationStatus = 'pending' | 'verified' | 'expired' | 'rejected'

export type ApplicationStatus = 'pending' | 'accepted' | 'rejected' | 'countered'

export interface VerificationBadge {
  category: VerificationCategory
  status: VerificationStatus
  value: string | null
  provider: string | null
  issuedAt: string | null
  expiresAt: string | null
}

export interface ProfileOwner {
  id: string
  name: string
  handle: string
  avatarUrl: string | null
  verifications: VerificationBadge[]
}

export interface Profile {
  id: string
  ownerId: string
  owner: ProfileOwner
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

export interface Application {
  id: string
  profileId: string
  applicantId: string
  applicant: { id: string; name: string; handle: string; avatarUrl: string | null; ratingAvg: number }
  profile?: { id: string; tagline: string; ownerId: string; owner: { name: string; avatarUrl: string | null } }
  duration: 'monthly' | 'yearly'
  slotsRequested: number
  exclusiveAll: boolean
  offeredPrice: number | null
  message: string | null
  status: ApplicationStatus
  awardedSlots: number | null
  counterPrice: number | null
  createdAt: string
}

export interface Partnership {
  id: string
  profileId: string
  profile: { id: string; tagline: string; monthlyPrice: number; yearlyPrice: number }
  ownerId: string
  owner: { id: string; name: string; handle: string; avatarUrl: string | null }
  holderId: string
  holder: { id: string; name: string; handle: string; avatarUrl: string | null }
  duration: 'monthly' | 'yearly'
  slots: number
  pricePaid: number
  startDate: string
  endDate: string
  active: boolean
  meetingsThisMonth: number
  ratingGiven: number | null
}

export type TransactionType =
  | 'deposit'
  | 'withdraw'
  | 'subscription'
  | 'upkeep'
  | 'payout'
  | 'fee'
  | 'reserve'
  | 'escrow'
  | 'refund'

export interface Transaction {
  id: string
  type: TransactionType
  amount: number
  currency: string
  status: string
  description: string | null
  intentId: string | null
  blockchainHash: string | null
  createdAt: string
}

export interface Meeting {
  id: string
  partnershipId: string | null
  initiatorId: string
  initiator: { id: string; name: string; avatarUrl: string | null }
  receiverId: string
  receiver: { id: string; name: string; avatarUrl: string | null }
  status: 'pending' | 'in_progress' | 'verified' | 'failed' | 'synced'
  distanceM: number | null
  durationSec: number | null
  signature: string | null
  verifiedAt: string | null
  syncedAt: string | null
  createdAt: string
}

export interface Swap {
  id: string
  market: 'subscriber' | 'owner'
  mode: 'temporary' | 'permanent'
  requesterId: string
  requester: { id: string; name: string; avatarUrl: string | null }
  offererId: string
  offerer: { id: string; name: string; avatarUrl: string | null }
  requestProfileId: string | null
  offerProfileId: string | null
  status: 'pending' | 'accepted' | 'rejected'
  effectiveAt: string | null
  createdAt: string
}

export interface Lottery {
  id: string
  creatorId: string
  creator: { id: string; name: string; avatarUrl: string | null }
  targetProfileId: string | null
  targetProfile: { id: string; tagline: string; owner: { name: string; avatarUrl: string | null } } | null
  title: string
  description: string
  ticketPrice: number
  maxTickets: number
  ticketsSold: number
  targetDuration: 'monthly' | 'yearly'
  targetSlots: number
  status: 'open' | 'drawing' | 'completed'
  drawAt: string
  winnerId: string | null
  myTickets: number
  createdAt: string
}

export interface Conversation {
  id: string
  partner: { id: string; name: string; avatarUrl: string | null; handle: string }
  lastMessage: string
  lastAt: string
  unread: number
}

export interface Message {
  id: string
  conversationId: string
  senderId: string
  body: string
  kind: 'text' | 'photo' | 'video' | 'voice' | 'video_call'
  createdAt: string
}

export interface AppConfig {
  id: string
  maxProfilesSubscribed: number
  maxPartnersPerProfile: number
  platformFeePct: number
  upkeepPct: number
  reservePct: number
  escrowPct: number
  ratingPayoutMap: { rating: number; payout: number }[]
  blockchain: string
}

export interface Wallet {
  balance: number
  currency: string
  walletAddress: string
  pendingPayout: number
  lockedReserve: number
}

export interface Rating {
  id: string
  profileId: string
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
