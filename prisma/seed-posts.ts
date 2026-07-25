import { db } from '../src/lib/db'

const VIDEO_URLS = [
  'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4',
  'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4',
  'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4',
  'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerMeltdowns.mp4',
  'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4',
  'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/SubaruOutbackOnStreetAndDirt.mp4',
  'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4',
  'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/VolkswagenGTIReview.mp4',
  'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/WeAreGoingOnBullrun.mp4',
  'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/WhatCarCanYouGetForAGrand.mp4',
]

const PHOTO_URLS = [
  'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=800&h=1200&fit=crop',
  'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=800&h=1200&fit=crop',
  'https://images.unsplash.com/photo-1438761681033-6461ffad8d80?w=800&h=1200&fit=crop',
  'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=800&h=1200&fit=crop',
  'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=800&h=1200&fit=crop',
  'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=800&h=1200&fit=crop',
  'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=800&h=1200&fit=crop',
  'https://images.unsplash.com/photo-1463453091185-61582044d556?w=800&h=1200&fit=crop',
  'https://images.unsplash.com/photo-1490806843957-31f4c9a91c65?w=800&h=1200&fit=crop',
  'https://images.unsplash.com/photo-1519501025264-65ba15a82390?w=800&h=1200&fit=crop',
  'https://images.unsplash.com/photo-1469474968028-56623f02e42e?w=800&h=1200&fit=crop',
  'https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?w=800&h=1200&fit=crop',
]

const CAPTIONS = [
  'Sunday brunch at the gallery ✨', 'Behind the scenes of my latest exhibition',
  'Wine tasting in the hills 🍷', 'Morning routine that changed my life',
  'Travel diaries: Accra edition', 'The art of slow living',
  'Coffee, books, and quiet mornings', 'Studio tour — come see where the magic happens',
  'A day in my life as a curator', 'Weekend getaway 🌊',
  'My favorite corners of the city', 'Collection highlight: new arrivals',
  'Sunset from the rooftop 🌅', 'On set with the team',
  'Finding beauty in unexpected places',
]

async function main() {
  const existing = await db.post.count()
  if (existing > 0) { console.log(`Posts already seeded (${existing}). Skipping.`); return }
  const profiles = await db.profile.findMany({ include: { owner: true }, take: 12 })
  if (profiles.length === 0) { console.log('No profiles found.'); return }
  let created = 0
  for (const profile of profiles) {
    const numPosts = 3 + Math.floor(Math.random() * 4)
    for (let i = 0; i < numPosts; i++) {
      const isVideo = Math.random() > 0.4
      const numPhotos = isVideo ? 1 : 2 + Math.floor(Math.random() * 4)
      const mediaUrls = isVideo
        ? [VIDEO_URLS[Math.floor(Math.random() * VIDEO_URLS.length)]]
        : Array.from({ length: numPhotos }, (_, j) => PHOTO_URLS[(created + j) % PHOTO_URLS.length])
      await db.post.create({ data: {
        userId: profile.ownerId, profileId: profile.id, type: isVideo ? 'video' : 'photos',
        caption: CAPTIONS[created % CAPTIONS.length], mediaUrls: JSON.stringify(mediaUrls),
        thumbnailUrl: mediaUrls[0], likes: Math.floor(Math.random() * 5000) + 100,
        comments: Math.floor(Math.random() * 200) + 5, shares: Math.floor(Math.random() * 300) + 10,
        views: (Math.floor(Math.random() * 5000) + 100) * (3 + Math.floor(Math.random() * 10)),
        active: true,
      }})
      created++
    }
  }
  console.log(`Seeded ${created} posts across ${profiles.length} profiles.`)
}
main().catch(console.error).finally(() => db.$disconnect())
