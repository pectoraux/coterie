/**
 * Weekly Upkeep Engine
 *
 * Profile owners can choose to receive upkeep fees weekly or monthly.
 * - Monthly: entire month's upkeep released after 1 verified meeting
 * - Weekly: monthly fee split into 4 weekly portions (25% each by default)
 *   Each week requires a separate verified meeting to release that week's portion
 *   Missed weeks = missed upkeep (funds stay locked in escrow)
 *
 * The rating-based payout percentage still applies to each released portion.
 * Example: 100 GHS monthly, weekly = 25 GHS/week
 *   Week 1 meeting verified, rating 4★ (70%) → 25 * 0.70 = 17.5 GHS released
 *   Week 2 no meeting → 0 GHS released (25 GHS stays in escrow)
 *   Week 3 meeting verified, rating 5★ (80%) → 25 * 0.80 = 20 GHS released
 *   Week 4 no meeting → 0 GHS released
 *   Total released: 37.5 GHS out of 100 GHS (rest stays locked)
 */

import { db } from '@/lib/db'

export interface UpkeepCalculation {
  monthlyFee: number
  frequency: 'weekly' | 'monthly'
  weeklyAmount: number
  weeksInCycle: number
  weeksVerified: number
  totalReleased: number
  totalLocked: number
  weeklyBreakdown: Array<{
    week: number
    verified: boolean
    rating?: number
    payoutPercent: number
    grossAmount: number
    releasedAmount: number
  }>
}

/**
 * Get the upkeep preference for a user.
 */
export async function getUpkeepPreference(userId: string) {
  let pref = await db.upkeepPreference.findUnique({ where: { userId } })
  if (!pref) {
    pref = await db.upkeepPreference.create({
      data: { userId, frequency: 'monthly', weeklyPercentage: 25.0 },
    })
  }
  return pref
}

/**
 * Set the upkeep frequency for a user.
 */
export async function setUpkeepFrequency(userId: string, frequency: 'weekly' | 'monthly') {
  return db.upkeepPreference.upsert({
    where: { userId },
    create: { userId, frequency, weeklyPercentage: 25.0 },
    update: { frequency },
  })
}

/**
 * Calculate the upkeep for a partnership cycle.
 *
 * @param partnershipId - The partnership to calculate for
 * @param monthlyFee - The monthly upkeep fee (before rating adjustment)
 * @param ratingPayoutMap - The rating → payout % mapping
 */
export async function calculateUpkeep(
  partnershipId: string,
  monthlyFee: number,
  ratingPayoutMap: Array<{ rating: number; payout: number }>,
): Promise<UpkeepCalculation> {
  // Get the partnership to find the owner
  const partnership = await db.partnership.findUnique({
    where: { id: partnershipId },
    include: { profile: { include: { owner: true } } },
  })
  if (!partnership) {
    throw new Error('Partnership not found')
  }

  const pref = await getUpkeepPreference(partnership.ownerId)
  const weeklyPct = pref.weeklyPercentage / 100
  const weeklyAmount = monthlyFee * weeklyPct
  const weeksInCycle = Math.round(1 / weeklyPct) // e.g., 25% = 4 weeks

  // Get weekly meeting records for this partnership
  const weeklyRecords = await db.weeklyMeetingRecord.findMany({
    where: { partnershipId },
    orderBy: { weekNumber: 'asc' },
  })

  const weeklyBreakdown = []
  let totalReleased = 0

  for (let week = 1; week <= weeksInCycle; week++) {
    const record = weeklyRecords.find(r => r.weekNumber === week)
    const verified = record?.verified ?? false
    const rating = record?.ratingAverage

    // Get payout percentage based on rating
    let payoutPercent = 0
    if (verified && rating) {
      payoutPercent = getPayoutPercentage(rating, ratingPayoutMap) / 100
    } else if (verified) {
      // Default to 60% (3-star) if no rating yet
      payoutPercent = 0.6
    }

    const grossAmount = weeklyAmount
    const releasedAmount = verified ? grossAmount * payoutPercent : 0
    totalReleased += releasedAmount

    weeklyBreakdown.push({
      week,
      verified,
      rating,
      payoutPercent: payoutPercent * 100,
      grossAmount,
      releasedAmount,
    })
  }

  return {
    monthlyFee,
    frequency: pref.frequency as 'weekly' | 'monthly',
    weeklyAmount,
    weeksInCycle,
    weeksVerified: weeklyBreakdown.filter(w => w.verified).length,
    totalReleased,
    totalLocked: monthlyFee - totalReleased,
    weeklyBreakdown,
  }
}

/**
 * Record a verified meeting for a specific week.
 * Called by the meeting verification flow.
 */
export async function recordWeeklyMeeting(
  partnershipId: string,
  weekNumber: number,
  meetingId: string,
  ratingAverage?: number,
) {
  const existing = await db.weeklyMeetingRecord.findUnique({
    where: { partnershipId_weekNumber: { partnershipId, weekNumber } },
  })

  if (existing) {
    return db.weeklyMeetingRecord.update({
      where: { id: existing.id },
      data: { verified: true, meetingId, ratingAverage },
    })
  }

  return db.weeklyMeetingRecord.create({
    data: { partnershipId, weekNumber, meetingId, verified: true, ratingAverage },
  })
}

/**
 * Get the current week number within a partnership cycle.
 * Week 1 = first 7 days, Week 2 = days 8-14, etc.
 */
export function getCurrentWeekNumber(startDate: Date): number {
  const daysSinceStart = Math.floor((Date.now() - startDate.getTime()) / 86400000)
  return Math.min(5, Math.floor(daysSinceStart / 7) + 1)
}

/**
 * Get the payout percentage for a given rating.
 */
function getPayoutPercentage(
  rating: number,
  ratingPayoutMap: Array<{ rating: number; payout: number }>,
): number {
  // Find the closest rating entry
  const sorted = [...ratingPayoutMap].sort((a, b) => a.rating - b.rating)
  let result = sorted[0]?.payout ?? 40

  for (const entry of sorted) {
    if (rating >= entry.rating) {
      result = entry.payout
    }
  }

  // Interpolate between entries for decimal ratings
  for (let i = 0; i < sorted.length - 1; i++) {
    if (rating >= sorted[i].rating && rating < sorted[i + 1].rating) {
      const ratio = (rating - sorted[i].rating) / (sorted[i + 1].rating - sorted[i].rating)
      result = sorted[i].payout + ratio * (sorted[i + 1].payout - sorted[i].payout)
    }
  }

  return Math.round(result * 10) / 10
}
