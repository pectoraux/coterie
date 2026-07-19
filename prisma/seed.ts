import { db } from '../src/lib/db'

const AVATARS = [
  'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1438761681033-6461ffad8d80?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=400&h=400&fit=crop',
  'https://images.unsplash.com/photo-1463453091185-61582044d556?w=400&h=400&fit=crop',
]

const COVERS = [
  'https://images.unsplash.com/photo-1490806843957-31f4c9a91c65?w=800&h=400&fit=crop',
  'https://images.unsplash.com/photo-1519501025264-65ba15a82390?w=800&h=400&fit=crop',
  'https://images.unsplash.com/photo-1469474968028-56623f02e42e?w=800&h=400&fit=crop',
  'https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?w=800&h=400&fit=crop',
]

const INTERESTS = [
  ['Art', 'Wine', 'Travel', 'Jazz'],
  ['Fitness', 'Photography', 'Hiking', 'Cinema'],
  ['Literature', 'Coffee', 'Architecture', 'Cooking'],
  ['Music', 'Sailing', 'Fashion', 'Wellness'],
  ['Tech', 'Startups', 'Tennis', 'Whisky'],
  ['Yoga', 'Meditation', 'Pottery', 'Gardening'],
]

const NAMES = [
  'Amara Okafor', 'Liam Bennett', 'Sofia Marchetti', 'Kenji Tanaka',
  'Zara Mensah', 'Mateo Rivera', 'Elena Petrova', 'Daniel Osei',
  'Yuki Sato', 'Nadia Haddad', 'Marcus Lindqvist', 'Priya Nair',
]

const CITIES = [
  { city: 'Accra', lat: 5.6037, lng: -0.1870 },
  { city: 'Accra', lat: 5.6010, lng: -0.1820 },
  { city: 'Accra', lat: 5.6050, lng: -0.1900 },
  { city: 'Accra', lat: 5.5980, lng: -0.1850 },
  { city: 'Kumasi', lat: 6.6666, lng: -1.6163 },
  { city: 'Accra', lat: 5.6070, lng: -0.1840 },
  { city: 'Accra', lat: 5.6000, lng: -0.1880 },
  { city: 'Accra', lat: 5.6040, lng: -0.1860 },
]

function handle(name: string) {
  return name.toLowerCase().replace(/[^a-z]/g, '').slice(0, 12)
}

async function main() {
  // Check if already seeded
  const existing = await db.user.count()
  if (existing > 0) {
    console.log(`Seed skipped — ${existing} users already exist.`)
    return
  }

  // App config
  await db.appConfig.create({
    data: { id: 'singleton' },
  })

  // Create "me" — the current user
  const me = await db.user.create({
    data: {
      email: 'you@coterie.app',
      name: 'Alex Hart',
      handle: 'alexhart',
      bio: 'Curator & collector. Building quietly.',
      avatarUrl: AVATARS[0],
      coverUrl: COVERS[0],
      location: 'Accra',
      lat: 5.6037,
      lng: -0.1870,
      interests: JSON.stringify(['Art', 'Wine', 'Travel', 'Architecture']),
      walletAddress: 'GDRXE2B6UCXANQJQZ2W3K7K3V5YHJ9MN4PQR8STUVWXY',
      twinBalance: 4820.5,
      tokenCurrency: 'tUSD',
      isOnboarded: true,
    },
  })

  // My verifications
  await db.verification.createMany({
    data: [
      { userId: me.id, category: 'std', status: 'verified', value: 'Clear', provider: 'LabCorp', issuedAt: new Date('2024-09-01'), expiresAt: new Date('2025-09-01') },
      { userId: me.id, category: 'height', status: 'verified', value: '182cm', provider: 'Coterie Agent', issuedAt: new Date('2024-08-15') },
      { userId: me.id, category: 'photography', status: 'verified', value: 'Pro Set', provider: 'Studio Lumière', issuedAt: new Date('2024-07-20') },
      { userId: me.id, category: 'appearance', status: 'verified', value: '8.7 / 10', provider: 'Coterie Agent', issuedAt: new Date('2024-08-01') },
      { userId: me.id, category: 'weight', status: 'pending', provider: 'Coterie Agent' },
      { userId: me.id, category: 'video', status: 'expired', provider: 'Studio Lumière', issuedAt: new Date('2023-06-01'), expiresAt: new Date('2024-06-01') },
    ],
  })

  // My owned profile
  const myProfile = await db.profile.create({
    data: {
      ownerId: me.id,
      tagline: 'Private art curation & evenings worth remembering',
      description: 'A curated circle for those who appreciate nuance. I host intimate gatherings, share access to private collections, and offer genuine companionship rooted in shared taste. Discretion is non-negotiable.',
      city: 'Accra',
      lat: 5.6037,
      lng: -0.1870,
      monthlyPrice: 240,
      yearlyPrice: 2400,
      maxPartners: 12,
      activePartners: 4,
      minDuration: 'monthly',
      hagglingEnabled: true,
      exclusivityOpen: true,
      ratingAvg: 4.7,
      ratingCount: 18,
      responseRate: 0.94,
    },
  })

  // Create other users + profiles
  const others = []
  for (let i = 1; i < NAMES.length; i++) {
    const name = NAMES[i]
    const c = CITIES[i % CITIES.length]
    const u = await db.user.create({
      data: {
        email: `${handle(name)}@coterie.app`,
        name,
        handle: handle(name) + (i < 10 ? '0' + i : i),
        bio: `${name.split(' ')[0]} believes in slow mornings and honest conversations.`,
        avatarUrl: AVATARS[i % AVATARS.length],
        coverUrl: COVERS[i % COVERS.length],
        location: c.city,
        lat: c.lat + (Math.random() - 0.5) * 0.02,
        lng: c.lng + (Math.random() - 0.5) * 0.02,
        interests: JSON.stringify(INTERESTS[i % INTERESTS.length]),
        walletAddress: 'G' + Math.random().toString(36).slice(2, 46).toUpperCase(),
        twinBalance: Math.round(Math.random() * 8000 * 100) / 100,
        tokenCurrency: ['tUSD', 'tEUR', 'tGHS', 'tNGN', 'tKES'][i % 5],
        isOnboarded: true,
      },
    })
    others.push(u)

    const p = await db.profile.create({
      data: {
        ownerId: u.id,
        tagline: [
          'Quiet luxury, loud ideas',
          'Adventure with a side of ceremony',
          'Where curiosity meets commitment',
          'Sunday slow, weekday sharp',
          'Stories over small talk',
          'Collecting moments, not things',
        ][i % 6],
        description: `${name.split(' ')[0]} offers a partnership grounded in ${INTERESTS[i % INTERESTS.length].slice(0, 2).join(' & ')}. Reliable, authentic, and attentive to detail.`,
        city: c.city,
        lat: u.lat!,
        lng: u.lng!,
        monthlyPrice: [120, 180, 240, 300, 360, 420, 500][i % 7],
        yearlyPrice: [1200, 1800, 2400, 3000, 3600, 4200, 5000][i % 7],
        maxPartners: [10, 15, 20, 25][i % 4],
        activePartners: Math.floor(Math.random() * 12),
        minDuration: i % 3 === 0 ? 'yearly' : 'monthly',
        hagglingEnabled: i % 2 === 0,
        exclusivityOpen: i % 3 !== 0,
        ratingAvg: Math.round((3.8 + Math.random() * 1.2) * 10) / 10,
        ratingCount: Math.floor(Math.random() * 40) + 3,
        responseRate: Math.round((0.7 + Math.random() * 0.29) * 100) / 100,
      },
    })

    // verifications for others
    const cats = ['std', 'height', 'weight', 'photography', 'video', 'appearance']
    const vData = cats.map((cat, idx) => ({
      userId: u.id,
      category: cat,
      status: i % 4 === 0 && idx === 1 ? 'pending' : idx % 5 === 0 ? 'expired' : 'verified',
      value: cat === 'height' ? `${160 + Math.floor(Math.random() * 25)}cm` : cat === 'weight' ? `${55 + Math.floor(Math.random() * 35)}kg` : cat === 'appearance' ? `${(7 + Math.random() * 2.5).toFixed(1)} / 10` : cat === 'std' ? 'Clear' : cat === 'photography' ? 'Pro Set' : 'Profile Video',
      provider: cat === 'std' ? 'LabCorp' : cat === 'photography' || cat === 'video' ? 'Studio Lumière' : 'Coterie Agent',
      issuedAt: new Date(Date.now() - Math.random() * 200 * 86400000),
      expiresAt: cat === 'std' || cat === 'video' ? new Date(Date.now() + Math.random() * 300 * 86400000) : undefined,
    }))
    await db.verification.createMany({ data: vData })
  }

  // Incoming applications to MY profile
  const incomingSamples = [
    { idx: 1, duration: 'monthly', slots: 1, exclusiveAll: false, offeredPrice: null, message: 'I loved your approach to slow gatherings. Would love to join.', status: 'pending' },
    { idx: 2, duration: 'yearly', slots: 2, exclusiveAll: true, offeredPrice: 2200, message: 'Seeking exclusivity for the year. Counter welcome.', status: 'pending' },
    { idx: 3, duration: 'monthly', slots: 1, exclusiveAll: false, offeredPrice: 200, message: 'On a tighter budget — open to a reduced tier?', status: 'countered', counterPrice: 220 },
    { idx: 4, duration: 'monthly', slots: 1, exclusiveAll: false, offeredPrice: null, message: 'First time here. Excited to connect.', status: 'accepted', awardedSlots: 1 },
    { idx: 5, duration: 'yearly', slots: 3, exclusiveAll: false, offeredPrice: 2300, message: 'Booking multiple slots for my team.', status: 'rejected' },
  ]
  for (const s of incomingSamples) {
    const applicant = others[s.idx]
    await db.application.create({
      data: {
        profileId: myProfile.id,
        applicantId: applicant.id,
        duration: s.duration,
        slotsRequested: s.slots,
        exclusiveAll: s.exclusiveAll,
        offeredPrice: s.offeredPrice,
        message: s.message,
        status: s.status,
        awardedSlots: s.awardedSlots ?? null,
        counterPrice: s.counterPrice ?? null,
      },
    })
  }

  // My outgoing applications
  await db.application.create({
    data: {
      profileId: (await db.profile.findFirst({ where: { ownerId: others[1].id } }))!.id,
      applicantId: me.id,
      duration: 'monthly',
      slotsRequested: 1,
      exclusiveAll: false,
      offeredPrice: 160,
      message: 'Genuinely drawn to your travel stories. Hoping for a spot.',
      status: 'pending',
    },
  })
  await db.application.create({
    data: {
      profileId: (await db.profile.findFirst({ where: { ownerId: others[2].id } }))!.id,
      applicantId: me.id,
      duration: 'yearly',
      slotsRequested: 1,
      exclusiveAll: true,
      offeredPrice: 1700,
      message: 'Interested in exclusive yearly access.',
      status: 'countered',
      counterPrice: 1900,
    },
  })

  // My active partnerships (ones I subscribe to)
  const partners3 = await db.profile.findFirst({ where: { ownerId: others[3].id } })
  const partners5 = await db.profile.findFirst({ where: { ownerId: others[5].id } })
  const partners7 = await db.profile.findFirst({ where: { ownerId: others[7].id } })
  const now = new Date()
  const addDays = (d: number) => new Date(now.getTime() + d * 86400000)

  const p1 = await db.partnership.create({
    data: {
      profileId: partners3!.id,
      ownerId: others[3].id,
      holderId: me.id,
      duration: 'monthly',
      slots: 1,
      pricePaid: 240,
      startDate: addDays(-12),
      endDate: addDays(18),
      active: true,
      meetingsThisMonth: 1,
      ratingGiven: null,
    },
  })
  const p2 = await db.partnership.create({
    data: {
      profileId: partners5!.id,
      ownerId: others[5].id,
      holderId: me.id,
      duration: 'yearly',
      slots: 1,
      pricePaid: 2400,
      startDate: addDays(-45),
      endDate: addDays(320),
      active: true,
      meetingsThisMonth: 0,
      ratingGiven: 5,
    },
  })
  await db.partnership.create({
    data: {
      profileId: partners7!.id,
      ownerId: others[7].id,
      holderId: me.id,
      duration: 'monthly',
      slots: 2,
      pricePaid: 600,
      startDate: addDays(-3),
      endDate: addDays(27),
      active: true,
      meetingsThisMonth: 0,
      ratingGiven: null,
    },
  })

  // Incoming partnerships to MY profile (subscribers of me)
  await db.partnership.create({
    data: {
      profileId: myProfile.id,
      ownerId: me.id,
      holderId: others[4].id,
      duration: 'monthly',
      slots: 1,
      pricePaid: 240,
      startDate: addDays(-8),
      endDate: addDays(22),
      active: true,
      meetingsThisMonth: 1,
    },
  })
  await db.partnership.create({
    data: {
      profileId: myProfile.id,
      ownerId: me.id,
      holderId: others[6].id,
      duration: 'yearly',
      slots: 1,
      pricePaid: 2400,
      startDate: addDays(-60),
      endDate: addDays(305),
      active: true,
      meetingsThisMonth: 1,
    },
  })

  // Wallet transactions for me
  await db.transaction.createMany({
    data: [
      { userId: me.id, type: 'deposit', amount: 2000, description: 'Stripe deposit', intentId: 'int_001', blockchainHash: 'h_' + Math.random().toString(16).slice(2, 18), createdAt: addDays(-50) },
      { userId: me.id, type: 'subscription', amount: -240, description: `Subscription → ${others[3].name}`, intentId: 'int_002', createdAt: addDays(-12) },
      { userId: me.id, type: 'upkeep', amount: 144, description: 'Partner upkeep (incoming)', intentId: 'int_003', createdAt: addDays(-12) },
      { userId: me.id, type: 'subscription', amount: -2400, description: `Yearly subscription → ${others[5].name}`, intentId: 'int_004', createdAt: addDays(-45) },
      { userId: me.id, type: 'payout', amount: 96, description: 'Monthly payout (2★ → 50%)', intentId: 'int_005', createdAt: addDays(-5) },
      { userId: me.id, type: 'deposit', amount: 3000, description: 'Mobile Money (MTN)', intentId: 'int_006', blockchainHash: 'h_' + Math.random().toString(16).slice(2, 18), createdAt: addDays(-30) },
      { userId: me.id, type: 'subscription', amount: -600, description: `Subscription → ${others[7].name}`, intentId: 'int_007', createdAt: addDays(-3) },
      { userId: me.id, type: 'payout', amount: 168, description: 'Partner upkeep payout', intentId: 'int_008', createdAt: addDays(-2) },
    ],
  })

  // Ratings
  await db.rating.createMany({
    data: [
      { profileId: myProfile.id, raterId: others[4].id, rateeId: me.id, role: 'owner', month: '2025-01', authenticity: 5, communication: 5, reliability: 4, appointments: 5, matching: 5, average: 4.8, comment: 'Genuine and attentive.' },
      { profileId: myProfile.id, raterId: others[6].id, rateeId: me.id, role: 'owner', month: '2025-01', authenticity: 4, communication: 5, reliability: 5, appointments: 4, matching: 5, average: 4.6 },
      { profileId: partners3!.id, raterId: me.id, rateeId: others[3].id, role: 'subscriber', month: '2025-01', politeness: 5, honesty: 4, reliability: 4, commitments: 5, average: 4.5 },
    ],
  })

  // Meetings
  await db.meeting.create({
    data: {
      partnershipId: p1.id,
      initiatorId: me.id,
      receiverId: others[3].id,
      status: 'verified',
      distanceM: 0.7,
      durationSec: 215,
      signature: '0x' + Math.random().toString(16).slice(2, 66),
      verifiedAt: addDays(-6),
      syncedAt: addDays(-6),
    },
  })
  await db.meeting.create({
    data: {
      partnershipId: p2.id,
      initiatorId: me.id,
      receiverId: others[5].id,
      status: 'pending',
      createdAt: addDays(-1),
    },
  })

  // Swaps
  await db.swap.create({
    data: {
      market: 'subscriber',
      mode: 'temporary',
      requesterId: others[4].id,
      offererId: me.id,
      requestProfileId: myProfile.id,
      offerProfileId: partners3!.id,
      status: 'pending',
      effectiveAt: addDays(22),
    },
  })
  await db.swap.create({
    data: {
      market: 'owner',
      mode: 'permanent',
      requesterId: me.id,
      offererId: others[6].id,
      requestProfileId: myProfile.id,
      offerProfileId: (await db.profile.findFirst({ where: { ownerId: others[6].id } }))!.id,
      status: 'pending',
      effectiveAt: addDays(22),
    },
  })

  // Lotteries
  const lot1 = await db.lottery.create({
    data: {
      creatorId: others[0].id,
      targetProfileId: partners3!.id,
      title: 'Send 5 friends to Sofia for a year',
      description: 'Fundraising lottery to gift five yearly subscriptions to Sofia Marchetti’s circle. Every ticket brings someone closer to a verified, long-term partnership.',
      ticketPrice: 25,
      maxTickets: 480,
      ticketsSold: 312,
      targetDuration: 'yearly',
      targetSlots: 5,
      status: 'open',
      drawAt: addDays(9),
    },
  })
  await db.lotteryTicket.create({ data: { lotteryId: lot1.id, userId: me.id, quantity: 4 } })

  const lot2 = await db.lottery.create({
    data: {
      creatorId: others[2].id,
      targetProfileId: (await db.profile.findFirst({ where: { ownerId: others[2].id } }))!.id,
      title: 'Monthly membership giveaway x10',
      description: 'Ten monthly subscriptions up for grabs. Community-funded, community-won.',
      ticketPrice: 10,
      maxTickets: 600,
      ticketsSold: 88,
      targetDuration: 'monthly',
      targetSlots: 10,
      status: 'open',
      drawAt: addDays(20),
    },
  })

  // Conversations + messages
  const conv = await db.conversation.create({
    data: {
      userAId: me.id,
      userBId: others[3].id,
      partnershipId: p1.id,
    },
  })
  await db.message.createMany({
    data: [
      { conversationId: conv.id, senderId: others[3].id, body: 'Looking forward to this month’s gathering. The gallery opens at 7.', kind: 'text', createdAt: addDays(-6) },
      { conversationId: conv.id, senderId: me.id, body: 'Wouldn’t miss it. I’ll bring the catalogue.', kind: 'text', createdAt: addDays(-6) },
      { conversationId: conv.id, senderId: others[3].id, body: 'Perfect. Discretion as always.', kind: 'text', createdAt: addDays(-5) },
    ],
  })

  console.log('Seed complete.')
  console.log(`- ${await db.user.count()} users`)
  console.log(`- ${await db.profile.count()} profiles`)
  console.log(`- ${await db.application.count()} applications`)
  console.log(`- ${await db.partnership.count()} partnerships`)
  console.log(`- ${await db.transaction.count()} transactions`)
  console.log(`- ${await db.verification.count()} verifications`)
  console.log(`- ${await db.meeting.count()} meetings`)
  console.log(`- ${await db.lottery.count()} lotteries`)
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(async () => {
    await db.$disconnect()
  })
