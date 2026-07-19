/**
 * Recommendation Engine — a modular, replaceable scoring engine that ranks
 * candidate profiles for a given user.
 *
 * Architecture:
 *  - `RecommendationScorer` interface — a pluggable scorer that returns a
 *    0..100 score + human-readable reasons for a single candidate.
 *  - `ScoreContext` — the enriched per-candidate context passed to scorers.
 *  - `WeightedRecommendationEngine` — blends multiple scorers using
 *    configurable weights (from `AppConfig.recWeights`) into a final score.
 *  - `recommendationEngine` — a facade singleton that delegates to the
 *    active engine and exposes `registerScorer` / `replaceEngine` so an ML
 *    model can replace the engine later without touching callers.
 *
 * Snapshots: results are cached per user in `RecommendationSnapshot` and
 * recomputed if older than 5 minutes. `recomputeSnapshot` forces a refresh.
 *
 * Default scorers (each returns 0..100 + reasons):
 *  - ProximityScorer (distance via haversine)
 *  - VerificationScorer (verified badge count)
 *  - RatingScorer (profile.ratingAvg)
 *  - SharedInterestScorer (overlap of interests)
 *  - ResponseRateScorer (profile.responseRate)
 *  - ActivityScorer (owner lastLoginAt / profile age)
 *  - PartnershipSuccessScorer (completed partnerships)
 *  - MeetingFrequencyScorer (meetings per active partnership)
 *  - LotteryParticipationScorer (lottery tickets bought)
 */

import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface ScoreContextMe {
  id: string
  lat: number
  lng: number
  interests: string[]
}

export interface ScoreContextProfile {
  id: string
  ownerId: string
  lat: number
  lng: number
  city: string
  tagline: string
  monthlyPrice: number
  yearlyPrice: number
  ratingAvg: number
  ratingCount: number
  responseRate: number
  activePartners: number
  maxPartners: number
  createdAt: Date
}

export interface ScoreContextOwner {
  id: string
  name: string
  handle: string
  avatarUrl: string | null
  interests: string[]
  createdAt: Date
  lastLoginAt: Date | null
}

export interface ScoreContextVerifications {
  total: number
  verified: number
  categories: string[]
}

export interface ScoreContextRatings {
  /** Owner-side reputation average (1..5). */
  average: number
  count: number
}

export interface ScoreContextPartnershipHistory {
  total: number
  completed: number
  active: number
  terminated: number
}

export interface ScoreContextActivity {
  lastActiveAt: Date | null
  profileAgeDays: number
}

export interface ScoreContextLotteryParticipation {
  entered: number
  won: number
}

export interface ScoreContext {
  me: ScoreContextMe
  profile: ScoreContextProfile
  owner: ScoreContextOwner
  verifications: ScoreContextVerifications
  ratings: ScoreContextRatings
  partnershipHistory: ScoreContextPartnershipHistory
  /** Meetings per active partnership in the last 30 days. */
  meetingFrequency: number
  responseRate: number
  activity: ScoreContextActivity
  lotteryParticipation: ScoreContextLotteryParticipation
}

export interface RecommendationScorer {
  /** Stable identifier used to look up the weight in `AppConfig.recWeights`. */
  name: string
  /** Default weight (0..1) used if absent from the config. */
  weight: number
  /** Return a 0..100 score for the candidate. */
  score(ctx: ScoreContext): number
  /** Return human-readable reason strings (may be empty). */
  reasons(ctx: ScoreContext): string[]
}

export interface RecommendOptions {
  filter?: string
  limit?: number
  offset?: number
}

export interface RecommendationItem {
  profileId: string
  ownerId: string
  score: number
  reasons: string[]
}

export interface RecommendationResult {
  items: RecommendationItem[]
  total: number
  offset: number
  limit: number
  computedAt: Date
  engine: string
}

export interface RecommendationEngine {
  recommend(userId: string, opts?: RecommendOptions): Promise<RecommendationResult>
  recomputeSnapshot(userId: string): Promise<RecommendationResult>
  registerScorer?(scorer: RecommendationScorer): void
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function daysBetween(a: Date, b: Date): number {
  return Math.max(0, Math.round((b.getTime() - a.getTime()) / 86400000))
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n))
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

interface RecWeights {
  distance: number
  verification: number
  rating: number
  interests: number
  response: number
  activity: number
  partnershipSuccess: number
  meetingFrequency: number
  lotteryParticipation: number
  [k: string]: number
}

function parseRecWeights(s: string | null | undefined): RecWeights {
  const defaults: RecWeights = {
    distance: 0.32,
    verification: 0.2,
    rating: 0.18,
    interests: 0.12,
    response: 0.1,
    activity: 0.08,
    partnershipSuccess: 0.05,
    meetingFrequency: 0.05,
    lotteryParticipation: 0.03,
  }
  if (!s) return defaults
  try {
    const v = JSON.parse(s)
    if (v && typeof v === 'object') {
      return { ...defaults, ...(v as Record<string, number>) }
    }
  } catch {
    // fall through to defaults
  }
  return defaults
}

// ─────────────────────────────────────────────────────────────────────────────
// Concrete scorers
// ─────────────────────────────────────────────────────────────────────────────

/** Proximity — closer is better. 0km → 100, 12.5km+ → 0. */
export class ProximityScorer implements RecommendationScorer {
  name = 'distance'
  weight = 0.32
  score(ctx: ScoreContext): number {
    const d = haversineKm(
      ctx.me.lat,
      ctx.me.lng,
      ctx.profile.lat,
      ctx.profile.lng,
    )
    return clamp(100 - d * 8, 0, 100)
  }
  reasons(ctx: ScoreContext): string[] {
    const d = haversineKm(
      ctx.me.lat,
      ctx.me.lng,
      ctx.profile.lat,
      ctx.profile.lng,
    )
    if (d < 2) return ['Very close by']
    if (d < 8) return ['Nearby this week']
    if (d < 25) return ['Within reach']
    return []
  }
}

/** Verification — more verified badges is better. */
export class VerificationScorer implements RecommendationScorer {
  name = 'verification'
  weight = 0.2
  score(ctx: ScoreContext): number {
    return clamp((ctx.verifications.verified / 6) * 100, 0, 100)
  }
  reasons(ctx: ScoreContext): string[] {
    if (ctx.verifications.verified >= 5) return ['Highly verified']
    if (ctx.verifications.verified >= 3) return ['Verified profile']
    return []
  }
}

/** Rating — higher average is better. */
export class RatingScorer implements RecommendationScorer {
  name = 'rating'
  weight = 0.18
  score(ctx: ScoreContext): number {
    if (ctx.ratings.count === 0) return 50 // neutral when no ratings yet
    return clamp((ctx.ratings.average / 5) * 100, 0, 100)
  }
  reasons(ctx: ScoreContext): string[] {
    if (ctx.ratings.count === 0) return []
    if (ctx.ratings.average >= 4.6) return ['Top-rated this month']
    if (ctx.ratings.average >= 4.0) return ['Well-rated']
    return []
  }
}

/** Shared interests — more overlap is better. */
export class SharedInterestScorer implements RecommendationScorer {
  name = 'interests'
  weight = 0.12
  score(ctx: ScoreContext): number {
    const mine = new Set(ctx.me.interests)
    const theirs = new Set(ctx.owner.interests)
    let shared = 0
    for (const i of mine) if (theirs.has(i)) shared++
    return clamp(Math.min(100, shared * 22), 0, 100)
  }
  reasons(ctx: ScoreContext): string[] {
    const mine = new Set(ctx.me.interests)
    const shared = ctx.owner.interests.filter((i) => mine.has(i))
    if (shared.length === 0) return []
    return [
      `${shared.length} shared interest${shared.length > 1 ? 's' : ''}: ${shared.slice(0, 2).join(', ')}`,
    ]
  }
}

/** Response rate — faster responders are better. */
export class ResponseRateScorer implements RecommendationScorer {
  name = 'response'
  weight = 0.1
  score(ctx: ScoreContext): number {
    return clamp(ctx.responseRate * 100, 0, 100)
  }
  reasons(ctx: ScoreContext): string[] {
    if (ctx.responseRate >= 0.9) return ['Fast responder']
    return []
  }
}

/** Activity — recently active + established profiles score higher. */
export class ActivityScorer implements RecommendationScorer {
  name = 'activity'
  weight = 0.08
  score(ctx: ScoreContext): number {
    let s = 50
    if (ctx.activity.lastActiveAt) {
      const daysSince = daysBetween(ctx.activity.lastActiveAt, new Date())
      if (daysSince <= 1) s += 30
      else if (daysSince <= 7) s += 20
      else if (daysSince <= 30) s += 10
      else s -= 10
    }
    // Bonus for established profiles (>= 30 days old).
    if (ctx.activity.profileAgeDays >= 30) s += 10
    return clamp(s, 0, 100)
  }
  reasons(ctx: ScoreContext): string[] {
    if (!ctx.activity.lastActiveAt) return []
    const daysSince = daysBetween(ctx.activity.lastActiveAt, new Date())
    if (daysSince <= 1) return ['Active today']
    if (daysSince <= 7) return ['Active this week']
    return []
  }
}

/** Partnership success — owners with many completed partnerships are reliable. */
export class PartnershipSuccessScorer implements RecommendationScorer {
  name = 'partnershipSuccess'
  weight = 0.05
  score(ctx: ScoreContext): number {
    const completed = ctx.partnershipHistory.completed
    const terminated = ctx.partnershipHistory.terminated
    const total = ctx.partnershipHistory.total
    if (total === 0) return 50
    // Success rate * volume signal.
    const successRate = completed / Math.max(1, total)
    const volumeSignal = Math.min(1, completed / 5)
    return clamp((successRate * 0.6 + volumeSignal * 0.4) * 100, 0, 100)
  }
  reasons(ctx: ScoreContext): string[] {
    if (ctx.partnershipHistory.completed >= 5) {
      return [`${ctx.partnershipHistory.completed} successful partnerships`]
    }
    return []
  }
}

/** Meeting frequency — regular meetings indicate an engaged owner. */
export class MeetingFrequencyScorer implements RecommendationScorer {
  name = 'meetingFrequency'
  weight = 0.05
  score(ctx: ScoreContext): number {
    return clamp(ctx.meetingFrequency * 15, 0, 100)
  }
  reasons(ctx: ScoreContext): string[] {
    if (ctx.meetingFrequency >= 4) return ['Regular meetings']
    return []
  }
}

/** Lottery participation — active in the lottery marketplace. */
export class LotteryParticipationScorer implements RecommendationScorer {
  name = 'lotteryParticipation'
  weight = 0.03
  score(ctx: ScoreContext): number {
    return clamp(ctx.lotteryParticipation.entered * 12, 0, 100)
  }
  reasons(ctx: ScoreContext): string[] {
    if (ctx.lotteryParticipation.entered >= 3) {
      return ['Active in lotteries']
    }
    return []
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// WeightedRecommendationEngine
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Blends multiple scorers using configurable weights (from
 * `AppConfig.recWeights`, overridable per-scorer). Computes a weighted sum
 * normalized to 0..100.
 */
export class WeightedRecommendationEngine implements RecommendationEngine {
  readonly engineName = 'weighted-v1'
  private scorers: RecommendationScorer[]
  private weights: RecWeights
  private weightsLoadedAt = 0
  private static readonly WEIGHT_TTL_MS = 60_000 // refresh weights every minute

  constructor(scorers?: RecommendationScorer[], weights?: RecWeights) {
    this.scorers =
      scorers ??
      [
        new ProximityScorer(),
        new VerificationScorer(),
        new RatingScorer(),
        new SharedInterestScorer(),
        new ResponseRateScorer(),
        new ActivityScorer(),
        new PartnershipSuccessScorer(),
        new MeetingFrequencyScorer(),
        new LotteryParticipationScorer(),
      ]
    this.weights = weights ?? this.defaultWeights()
  }

  private defaultWeights(): RecWeights {
    return {
      distance: 0.32,
      verification: 0.2,
      rating: 0.18,
      interests: 0.12,
      response: 0.1,
      activity: 0.08,
      partnershipSuccess: 0.05,
      meetingFrequency: 0.05,
      lotteryParticipation: 0.03,
    }
  }

  /** Register an additional scorer (or replace an existing one by name). */
  registerScorer(scorer: RecommendationScorer): void {
    const idx = this.scorers.findIndex((s) => s.name === scorer.name)
    if (idx >= 0) this.scorers[idx] = scorer
    else this.scorers.push(scorer)
  }

  private async refreshWeights(): Promise<void> {
    if (Date.now() - this.weightsLoadedAt < WeightedRecommendationEngine.WEIGHT_TTL_MS) return
    try {
      const config = await db.appConfig.findUnique({ where: { id: 'singleton' } })
      if (config?.recWeights) {
        this.weights = parseRecWeights(config.recWeights)
      }
    } catch {
      // keep current weights
    }
    this.weightsLoadedAt = Date.now()
  }

  /** Compute the blended score (0..100) + collected reasons for one context. */
  score(ctx: ScoreContext): { score: number; reasons: string[] } {
    let weightedSum = 0
    let totalWeight = 0
    const reasons: string[] = []
    for (const s of this.scorers) {
      const w = this.weights[s.name] ?? s.weight
      const sc = s.score(ctx)
      weightedSum += sc * w
      totalWeight += w
      const r = s.reasons(ctx)
      if (r.length > 0 && sc >= 50) reasons.push(...r)
    }
    const score = totalWeight > 0 ? weightedSum / totalWeight : 0
    return { score: round2(clamp(score, 0, 100)), reasons: reasons.slice(0, 4) }
  }

  async recommend(
    userId: string,
    opts: RecommendOptions = {},
  ): Promise<RecommendationResult> {
    const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100)
    const offset = Math.max(opts.offset ?? 0, 0)
    const FIVE_MIN = 5 * 60 * 1000

    // Check snapshot freshness.
    const snapshot = await db.recommendationSnapshot.findUnique({
      where: { userId },
    })
    const now = Date.now()
    let ranked: RecommendationItem[]
    let computedAt: Date

    if (snapshot && now - snapshot.computedAt.getTime() < FIVE_MIN) {
      ranked = JSON.parse(snapshot.snapshot) as RecommendationItem[]
      computedAt = snapshot.computedAt
    } else {
      ranked = await this.computeRankings(userId)
      computedAt = new Date()
      await db.recommendationSnapshot.upsert({
        where: { userId },
        create: {
          userId,
          snapshot: JSON.stringify(ranked),
          engine: this.engineName,
          computedAt,
        },
        update: {
          snapshot: JSON.stringify(ranked),
          engine: this.engineName,
          computedAt,
        },
      })
    }

    // Apply optional filter (substring on tagline/city/owner name).
    let filtered = ranked
    if (opts.filter) {
      const f = opts.filter.toLowerCase()
      // Filter is applied against cached reasons + profileId; for richer
      // filtering the caller should recompute.
      filtered = ranked.filter((r) =>
        r.reasons.some((x) => x.toLowerCase().includes(f)),
      )
    }

    const total = filtered.length
    const items = filtered.slice(offset, offset + limit)
    return {
      items,
      total,
      offset,
      limit,
      computedAt,
      engine: this.engineName,
    }
  }

  async recomputeSnapshot(
    userId: string,
  ): Promise<RecommendationResult> {
    const ranked = await this.computeRankings(userId)
    const computedAt = new Date()
    await db.recommendationSnapshot.upsert({
      where: { userId },
      create: {
        userId,
        snapshot: JSON.stringify(ranked),
        engine: this.engineName,
        computedAt,
      },
      update: {
        snapshot: JSON.stringify(ranked),
        engine: this.engineName,
        computedAt,
      },
    })
    return {
      items: ranked,
      total: ranked.length,
      offset: 0,
      limit: ranked.length,
      computedAt,
      engine: this.engineName,
    }
  }

  /**
   * Load candidates (active profiles I don't own), enrich each into a
   * ScoreContext, score, sort descending, and return the full ranked list.
   */
  private async computeRankings(userId: string): Promise<RecommendationItem[]> {
    await this.refreshWeights()

    const me = await db.user.findUnique({ where: { id: userId } })
    if (!me) return []
    const myInterests = safeParseInterests(me.interests)

    const profiles = await db.profile.findMany({
      where: { active: true, ownerId: { not: me.id } },
      include: { owner: true },
    })

    if (profiles.length === 0) return []

    const items: RecommendationItem[] = []
    const now = new Date()

    for (const p of profiles) {
      const ownerInterests = safeParseInterests(p.owner.interests)

      // Verifications.
      const verifications = await db.verificationBadge.findMany({
        where: { userId: p.ownerId },
        select: { category: true, status: true },
      })
      const verifiedCount = verifications.filter(
        (v) => v.status === 'verified',
      ).length

      // Ratings (owner role).
      const ratings = await db.rating.findMany({
        where: { rateeId: p.ownerId, role: 'owner' },
        select: { average: true },
      })
      const ratingAvg =
        ratings.length > 0
          ? ratings.reduce((s, r) => s + (r.average ?? 0), 0) / ratings.length
          : 0

      // Partnership history for the owner.
      const partnerships = await db.partnership.findMany({
        where: { ownerId: p.ownerId },
        select: { state: true },
      })
      const partnershipHistory = {
        total: partnerships.length,
        completed: partnerships.filter((x) => x.state === 'terminated').length,
        active: partnerships.filter((x) => x.state === 'active').length,
        terminated: partnerships.filter((x) => x.state === 'terminated').length,
      }

      // Meeting frequency (last 30 days).
      const thirtyDaysAgo = new Date(now.getTime() - 30 * 86400000)
      const meetings = await db.meeting.count({
        where: {
          partnership: { ownerId: p.ownerId },
          createdAt: { gte: thirtyDaysAgo },
          state: 'verified',
        },
      })
      const activePartners = Math.max(1, partnershipHistory.active)
      const meetingFrequency = meetings / activePartners

      // Lottery participation.
      const tickets = await db.lotteryTicket.count({
        where: { userId: p.ownerId },
      })
      const won = await db.lottery.count({
        where: { winnerId: p.ownerId },
      })

      const ctx: ScoreContext = {
        me: {
          id: me.id,
          lat: me.lat ?? 0,
          lng: me.lng ?? 0,
          interests: myInterests,
        },
        profile: {
          id: p.id,
          ownerId: p.ownerId,
          lat: p.lat,
          lng: p.lng,
          city: p.city,
          tagline: p.tagline,
          monthlyPrice: p.monthlyPrice,
          yearlyPrice: p.yearlyPrice,
          ratingAvg: p.ratingAvg,
          ratingCount: p.ratingCount,
          responseRate: p.responseRate,
          activePartners: p.activePartners,
          maxPartners: p.maxPartners,
          createdAt: p.createdAt,
        },
        owner: {
          id: p.owner.id,
          name: p.owner.name,
          handle: p.owner.handle,
          avatarUrl: p.owner.avatarUrl,
          interests: ownerInterests,
          createdAt: p.owner.createdAt,
          lastLoginAt: p.owner.lastLoginAt,
        },
        verifications: {
          total: verifications.length,
          verified: verifiedCount,
          categories: verifications.map((v) => v.category),
        },
        ratings: { average: ratingAvg, count: ratings.length },
        partnershipHistory,
        meetingFrequency,
        responseRate: p.responseRate,
        activity: {
          lastActiveAt: p.owner.lastLoginAt,
          profileAgeDays: daysBetween(p.createdAt, now),
        },
        lotteryParticipation: { entered: tickets, won },
      }

      const { score, reasons } = this.score(ctx)
      items.push({
        profileId: p.id,
        ownerId: p.ownerId,
        score,
        reasons: reasons.length > 0 ? reasons : ['New to your circle'],
      })
    }

    // Sort descending by score (stable for equal scores by profileId).
    items.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      return a.profileId.localeCompare(b.profileId)
    })

    await auditLog({
      action: 'recommendation.compute',
      entityType: 'User',
      entityId: userId,
      actorId: userId,
      after: { candidates: items.length, engine: this.engineName },
    })

    return items
  }
}

function safeParseInterests(s: string | null | undefined): string[] {
  if (!s) return []
  try {
    const v = JSON.parse(s)
    if (Array.isArray(v)) return v.filter((x) => typeof x === 'string')
  } catch {
    // ignore
  }
  return []
}

// ─────────────────────────────────────────────────────────────────────────────
// Facade singleton — allows replacing the engine without touching callers.
// ─────────────────────────────────────────────────────────────────────────────

class RecommendationEngineFacade implements RecommendationEngine {
  private engine: RecommendationEngine

  constructor(engine: RecommendationEngine) {
    this.engine = engine
  }

  async recommend(
    userId: string,
    opts?: RecommendOptions,
  ): Promise<RecommendationResult> {
    return this.engine.recommend(userId, opts)
  }

  async recomputeSnapshot(
    userId: string,
  ): Promise<RecommendationResult> {
    return this.engine.recomputeSnapshot(userId)
  }

  registerScorer(scorer: RecommendationScorer): void {
    if (this.engine.registerScorer) {
      this.engine.registerScorer(scorer)
    }
  }

  /** Replace the active engine (e.g. with an ML-backed implementation). */
  replaceEngine(engine: RecommendationEngine): void {
    this.engine = engine
  }
}

/** Singleton — the ONLY recommendation entry point business code uses. */
export const recommendationEngine = new RecommendationEngineFacade(
  new WeightedRecommendationEngine(),
)
