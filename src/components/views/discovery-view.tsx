'use client'

import { useEffect, useState, useRef, useCallback, useMemo } from 'react'
import { api, useApp } from '@/lib/store'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Heart, MessageCircle, Share2, ArrowRight, User, MapPin, Send, X, Sparkles, Handshake, Music, Volume2, VolumeX, Play, Plus, Camera, Film, Loader2, Link2, MessageCircle as MessageIcon, Users as UsersIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ProfileDetail } from '@/components/profile-detail'
import { toast } from 'sonner'
import type { Profile } from '@/lib/types'

interface Post {
  id: string; userId: string; profileId: string | null; type: 'video' | 'photos'
  caption: string | null; mediaUrls: string[]; thumbnailUrl: string | null
  likes: number; comments: number; shares: number; views: number; createdAt: string
  user: { id: string; name: string; handle: string; avatarUrl: string | null; role: string }
}
interface Comment { id: string; body: string; createdAt: string; user: { id: string; name: string; handle: string; avatarUrl: string | null } }
type FeedTab = 'foryou' | 'partners'

export function DiscoveryView() {
  const { refreshKey, bumpRefresh } = useApp()
  const [tab, setTab] = useState<FeedTab>('foryou')
  const [posts, setPosts] = useState<Post[]>([])
  const [partnerPosts, setPartnerPosts] = useState<Post[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedProfile, setSelectedProfile] = useState<Profile | null>(null)
  const [likedPosts, setLikedPosts] = useState<Set<string>>(new Set())
  const [showUpload, setShowUpload] = useState(false)
  const [sharePost, setSharePost] = useState<Post | null>(null)

  useEffect(() => {
    if (tab !== 'foryou') return
    setLoading(true)
    api<{ posts: Post[] }>('/api/posts?limit=50').then(d => setPosts(d.posts)).finally(() => setLoading(false))
  }, [tab, refreshKey])

  useEffect(() => {
    if (tab !== 'partners') return
    setLoading(true)
    api<{ subscribed: any[]; holders: any[] }>('/api/partnerships')
      .then(async d => {
        const partnerIds = d.subscribed.map((p: any) => p.ownerId)
        if (partnerIds.length === 0) { setPartnerPosts([]); return }
        const postsRes = await api<{ posts: Post[] }>(`/api/posts?limit=50`)
        setPartnerPosts(postsRes.posts.filter(p => partnerIds.includes(p.userId)))
      }).catch(() => setPartnerPosts([])).finally(() => setLoading(false))
  }, [tab, refreshKey])

  const activePosts = tab === 'foryou' ? posts : partnerPosts

  const toggleLike = useCallback((postId: string) => {
    setLikedPosts(prev => { const n = new Set(prev); if (n.has(postId)) n.delete(postId); else n.add(postId); return n })
    api(`/api/posts/${postId}/like`, { method: 'POST' }).catch(() => {})
  }, [])

  const openProfile = useCallback((profileId: string | null) => {
    if (!profileId) return
    api<{ profile: Profile }>(`/api/profiles/${profileId}`).then(d => setSelectedProfile(d.profile)).catch(() => toast.error('Could not load profile'))
  }, [])

  return (
    <>
      {/* TikTok-style top tabs — floating over the feed */}
      <div className="fixed top-14 md:top-16 left-0 right-0 z-30 flex justify-center pointer-events-none">
        <div className="flex gap-1 pointer-events-auto bg-black/30 backdrop-blur-md rounded-full px-1 py-1 mt-2">
          <button
            onClick={() => setTab('foryou')}
            className={cn('px-5 py-1.5 text-sm font-semibold rounded-full transition-colors', tab === 'foryou' ? 'bg-white text-black' : 'text-white/70 hover:text-white')}
          >For You</button>
          <button
            onClick={() => setTab('partners')}
            className={cn('px-5 py-1.5 text-sm font-semibold rounded-full transition-colors', tab === 'partners' ? 'bg-white text-black' : 'text-white/70 hover:text-white')}
          >Partners</button>
        </div>
      </div>

      {/* TikTok-style create button (bottom center, on brand) */}
      <button
        onClick={() => setShowUpload(true)}
        className="fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-30 h-12 w-12 rounded-2xl bg-gradient-to-br from-emerald-500 to-emerald-700 flex items-center justify-center shadow-lg shadow-emerald-900/40 active:scale-90 transition-transform"
        aria-label="Create post"
      >
        <Plus className="h-6 w-6 text-white" strokeWidth={2.5} />
      </button>

      {loading ? (
        <div className="flex items-center justify-center h-[calc(100dvh-3.5rem)] md:h-screen bg-black">
          <div className="animate-pulse text-white/60 flex items-center gap-2"><Sparkles className="h-5 w-5 animate-spin" /> Loading feed…</div>
        </div>
      ) : activePosts.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-[calc(100dvh-3.5rem)] md:h-screen bg-black text-white/60 gap-3">
          {tab === 'partners' ? (<><Handshake className="h-12 w-12 opacity-40" /><p>No partner content yet.</p></>) : (<><Sparkles className="h-12 w-12 opacity-40" /><p>No content yet.</p></>)}
          <Button onClick={() => setShowUpload(true)} className="mt-2 bg-emerald-600 hover:bg-emerald-700 text-white">
            <Plus className="h-4 w-4" /> Create your first post
          </Button>
        </div>
      ) : (
        <Feed
          posts={activePosts}
          likedPosts={likedPosts}
          onLike={toggleLike}
          onOpenProfile={openProfile}
          onShare={setSharePost}
        />
      )}

      {selectedProfile && <ProfileDetail profile={selectedProfile} open={!!selectedProfile} onClose={() => setSelectedProfile(null)} />}

      {showUpload && <UploadModal onClose={() => setShowUpload(false)} onUploaded={() => { setShowUpload(false); bumpRefresh() }} />}

      {sharePost && <ShareSheet post={sharePost} onClose={() => setSharePost(null)} />}
    </>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Feed — vertical snap-scroll = one card PER USER (user-to-user).
// Horizontal swipe = swap to next/prev post from the SAME user (in-place,
// does NOT advance the vertical position — the card stays, only its media
// changes, like swiping through a TikTok profile's grid).
// ─────────────────────────────────────────────────────────────────────────────

function Feed({ posts, likedPosts, onLike, onOpenProfile, onShare }: {
  posts: Post[]
  likedPosts: Set<string>
  onLike: (id: string) => void
  onOpenProfile: (profileId: string | null) => void
  onShare: (post: Post) => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [activeUserIndex, setActiveUserIndex] = useState(0)

  // Group posts by userId — ONE card per user in the vertical feed.
  const userGroups = useMemo(() => {
    const map = new Map<string, Post[]>()
    posts.forEach(p => {
      const arr = map.get(p.userId) || []
      arr.push(p)
      map.set(p.userId, arr)
    })
    return Array.from(map.values())
  }, [posts])

  // Track which user card is active via IntersectionObserver.
  useEffect(() => {
    const c = containerRef.current
    if (!c) return
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && entry.intersectionRatio > 0.6) {
            const idx = Number((entry.target as HTMLElement).dataset.userIndex)
            setActiveUserIndex(idx)
          }
        })
      },
      { root: c, threshold: [0.6] },
    )
    Array.from(c.children).forEach((child) => observer.observe(child))
    return () => observer.disconnect()
  }, [userGroups])

  return (
    <div
      ref={containerRef}
      className="h-[calc(100dvh-3.5rem)] md:h-screen overflow-y-scroll snap-y snap-mandatory scrollbar-hide bg-black"
      style={{ scrollbarWidth: 'none' }}
    >
      {userGroups.map((userPosts, userIdx) => (
        <UserCard
          key={userPosts[0].userId}
          userPosts={userPosts}
          userIndex={userIdx}
          isActive={userIdx === activeUserIndex}
          likedPosts={likedPosts}
          onLike={onLike}
          onOpenProfile={() => onOpenProfile(userPosts[0].profileId)}
          onShare={onShare}
        />
      ))}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// UserCard — one vertical snap-section per user.
// Holds an internal postIndex so horizontal swipes swap content IN PLACE.
// ─────────────────────────────────────────────────────────────────────────────

function UserCard({ userPosts, userIndex, isActive, likedPosts, onLike, onOpenProfile, onShare }: {
  userPosts: Post[]
  userIndex: number
  isActive: boolean
  likedPosts: Set<string>
  onLike: (id: string) => void
  onOpenProfile: () => void
  onShare: (post: Post) => void
}) {
  const [postIdx, setPostIdx] = useState(0)
  const [animDir, setAnimDir] = useState<'next' | 'prev' | null>(null)
  const post = userPosts[postIdx]

  // Horizontal swipe → next/prev post from the SAME user (in-place swap).
  const onSwipe = useCallback((dir: 'next' | 'prev') => {
    setPostIdx(prev => {
      if (dir === 'next' && prev < userPosts.length - 1) {
        setAnimDir('next')
        setTimeout(() => setAnimDir(null), 300)
        return prev + 1
      }
      if (dir === 'prev' && prev > 0) {
        setAnimDir('prev')
        setTimeout(() => setAnimDir(null), 300)
        return prev - 1
      }
      return prev
    })
  }, [userPosts.length])

  return (
    <div
      className="snap-start snap-always h-[calc(100dvh-3.5rem)] md:h-screen w-full flex items-center justify-center relative bg-black overflow-hidden"
      data-user-index={userIndex}
    >
      <FeedCard
        key={post.id}
        post={post}
        isActive={isActive}
        likedPosts={likedPosts}
        onLike={onLike}
        onOpenProfile={onOpenProfile}
        onSwipeHorizontal={onSwipe}
        onShare={onShare}
        sameUserPostCount={userPosts.length}
        sameUserPostPosition={postIdx + 1}
        animDir={animDir}
      />
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// FeedCard — full-screen post (TikTok style, on-brand emerald/gold)
// ─────────────────────────────────────────────────────────────────────────────

function FeedCard({ post, isActive, likedPosts, onLike, onOpenProfile, onSwipeHorizontal, onShare, sameUserPostCount, sameUserPostPosition, animDir }: {
  post: Post
  isActive: boolean
  likedPosts: Set<string>
  onLike: (id: string) => void
  onOpenProfile: () => void
  onSwipeHorizontal: (dir: 'next' | 'prev') => void
  onShare: (post: Post) => void
  sameUserPostCount: number
  sameUserPostPosition: number
  animDir: 'next' | 'prev' | null
}) {
  const [showComments, setShowComments] = useState(false)
  const [commentText, setCommentText] = useState('')
  const [comments, setComments] = useState<Comment[]>([])
  const [loadingComments, setLoadingComments] = useState(false)
  const [submittingComment, setSubmittingComment] = useState(false)
  const [muted, setMuted] = useState(true)
  const [paused, setPaused] = useState(false)
  const [doubleTapLike, setDoubleTapLike] = useState(false)
  const [sharing, setSharing] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const lastTap = useRef(0)
  const touchStart = useRef<{ x: number; y: number; t: number } | null>(null)
  const isVideo = post.type === 'video'
  const isLiked = likedPosts.has(post.id)

  // Auto-play active video, pause inactive.
  useEffect(() => {
    if (videoRef.current) {
      if (isActive && !paused && !showComments) {
        videoRef.current.play().catch(() => {})
      } else {
        videoRef.current.pause()
      }
    }
  }, [isActive, paused, showComments])

  // Sync muted state to video element.
  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted
  }, [muted])

  const loadComments = async () => {
    setLoadingComments(true)
    try {
      const d = await api<{ comments: Comment[] }>(`/api/posts/${post.id}/comments`)
      setComments(d.comments)
    } catch (e) {
      toast.error((e as Error).message || 'Failed to load comments')
    } finally {
      setLoadingComments(false)
    }
  }

  const submitComment = async () => {
    if (!commentText.trim() || submittingComment) return
    setSubmittingComment(true)
    try {
      const d = await api<{ comment: Comment }>(`/api/posts/${post.id}/comments`, {
        method: 'POST',
        body: JSON.stringify({ body: commentText.trim() }),
      })
      setComments(prev => [d.comment, ...prev])
      setCommentText('')
      toast.success('Comment posted')
    } catch (e) {
      toast.error((e as Error).message || 'Failed to comment')
    } finally {
      setSubmittingComment(false)
    }
  }

  // TikTok-style share: lift state to parent (DiscoveryView) so the share
  // sheet renders outside the FeedCard (which may unmount on post swap).
  // The share count is incremented in the background when the sheet opens.
  const handleShareClick = () => {
    if (sharing) return
    onShare(post)
    // Increment share count in the background (fire-and-forget).
    setSharing(true)
    api(`/api/posts/${post.id}/share`, { method: 'POST' })
      .catch(() => { /* non-fatal */ })
      .finally(() => setSharing(false))
  }

  // TikTok-style tap: single tap = pause/play, double tap = like.
  const handleTap = () => {
    const now = Date.now()
    if (now - lastTap.current < 300) {
      // Double tap → like
      if (!isLiked) onLike(post.id)
      setDoubleTapLike(true)
      setTimeout(() => setDoubleTapLike(false), 800)
      lastTap.current = 0
    } else {
      lastTap.current = now
      // Single tap → toggle pause (after small delay to allow double-tap detection)
      setTimeout(() => {
        if (lastTap.current && Date.now() - lastTap.current >= 280) {
          setPaused(p => !p)
          lastTap.current = 0
        }
      }, 300)
    }
  }

  // Touch swipe detection: horizontal → same user posts (in-place), vertical → native snap.
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0]
    touchStart.current = { x: t.clientX, y: t.clientY, t: Date.now() }
  }
  const onTouchEnd = (e: React.TouchEvent) => {
    if (!touchStart.current) return
    const t = e.changedTouches[0]
    const dx = t.clientX - touchStart.current.x
    const dy = t.clientY - touchStart.current.y
    const absDx = Math.abs(dx)
    const absDy = Math.abs(dy)
    // Only treat as horizontal swipe if horizontal movement dominates
    // and exceeds the threshold.
    if (absDx > 50 && absDx > absDy * 1.3) {
      onSwipeHorizontal(dx < 0 ? 'next' : 'prev')
    }
    touchStart.current = null
  }

  // Slide animation for in-place post swap.
  const slideClass = animDir === 'next'
    ? 'animate-[slideInRight_0.3s_ease-out]'
    : animDir === 'prev'
    ? 'animate-[slideInLeft_0.3s_ease-out]'
    : ''

  return (
    <>
      {/* Media — full-bleed, object-cover */}
      <div
        className={cn('absolute inset-0', slideClass)}
        onClick={isVideo ? handleTap : undefined}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        {isVideo ? (
          <video
            ref={videoRef}
            src={post.mediaUrls[0]}
            poster={post.thumbnailUrl || undefined}
            className="absolute inset-0 w-full h-full object-cover"
            loop
            muted={muted}
            playsInline
            autoPlay={isActive}
          />
        ) : (
          <img
            src={post.mediaUrls[0]}
            alt={post.caption || 'Post'}
            className="absolute inset-0 w-full h-full object-cover"
          />
        )}
        {/* Gradient overlay for readability */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/40 pointer-events-none" />
      </div>

      {/* Pause indicator */}
      {isVideo && paused && isActive && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
          <div className="h-20 w-20 rounded-full bg-black/50 backdrop-blur-md flex items-center justify-center">
            <Play className="h-10 w-10 text-white fill-white" />
          </div>
        </div>
      )}

      {/* Double-tap like animation (on-brand emerald) */}
      {doubleTapLike && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-20">
          <Heart className="h-28 w-28 text-emerald-400 fill-emerald-500 animate-ping" style={{ animationDuration: '0.8s' }} />
        </div>
      )}

      {/* Mute toggle (top-right) */}
      {isVideo && (
        <button
          onClick={() => setMuted(m => !m)}
          className="absolute top-20 right-4 z-20 h-9 w-9 rounded-full bg-black/40 backdrop-blur-md flex items-center justify-center"
          aria-label={muted ? 'Unmute' : 'Mute'}
        >
          {muted ? <VolumeX className="h-4 w-4 text-white" /> : <Volume2 className="h-4 w-4 text-white" />}
        </button>
      )}

      {/* Same-user post position indicator (only shows if user has >1 post) */}
      {sameUserPostCount > 1 && (
        <div className="absolute top-20 left-4 z-20 flex gap-1 items-center">
          {Array.from({ length: Math.min(sameUserPostCount, 5) }).map((_, i) => (
            <div
              key={i}
              className={cn(
                'h-1 rounded-full transition-all',
                i === sameUserPostPosition - 1 ? 'w-4 bg-emerald-400' : 'w-1.5 bg-white/40',
              )}
            />
          ))}
          {sameUserPostCount > 5 && (
            <span className="text-white/60 text-[10px] ml-1 font-medium">{sameUserPostPosition}/{sameUserPostCount}</span>
          )}
        </div>
      )}

      {/* TikTok watermark */}
      <div className="absolute top-1/2 right-2 -translate-y-1/2 rotate-[-90deg] origin-right pointer-events-none z-10">
        <div className="flex items-center gap-1.5 text-white/20 text-xs font-bold tracking-wide">
          <Sparkles className="h-3 w-3" />
          <span>@{post.user.handle} · Coterie</span>
        </div>
      </div>

      {/* Right-side action stack (TikTok style, on-brand) */}
      <div className="absolute right-2 bottom-32 flex flex-col gap-5 z-20">
        {/* Avatar with + button (on-brand emerald) */}
        <button onClick={onOpenProfile} className="relative mb-1">
          <Avatar className="h-12 w-12 border-2 border-white">
            <AvatarImage src={post.user.avatarUrl || undefined} />
            <AvatarFallback className="bg-emerald-700 text-white text-sm font-semibold">
              {post.user.name.split(' ').map(n => n[0]).join('')}
            </AvatarFallback>
          </Avatar>
          <div className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 h-5 w-5 rounded-full bg-emerald-500 flex items-center justify-center ring-2 ring-black">
            <span className="text-white text-xs font-bold leading-none">+</span>
          </div>
        </button>

        {/* Like (on-brand emerald, no circle background, just fills heart) */}
        <button onClick={() => onLike(post.id)} className="flex flex-col items-center gap-1">
          <div className="h-11 w-11 flex items-center justify-center transition-transform active:scale-90">
            <Heart className={cn('h-8 w-8 transition-all', isLiked ? 'text-emerald-400 fill-emerald-500 scale-110' : 'text-white drop-shadow-lg')} />
          </div>
          <span className="text-white text-xs font-semibold drop-shadow">{(post.likes + (isLiked ? 1 : 0)).toLocaleString()}</span>
        </button>

        {/* Comments */}
        <button onClick={() => { setShowComments(true); loadComments() }} className="flex flex-col items-center gap-1">
          <div className="h-11 w-11 flex items-center justify-center transition-transform active:scale-90">
            <MessageCircle className="h-8 w-8 text-white drop-shadow-lg" />
          </div>
          <span className="text-white text-xs font-semibold drop-shadow">{post.comments}</span>
        </button>

        {/* Share */}
        <button onClick={handleShareClick} disabled={sharing} className="flex flex-col items-center gap-1 disabled:opacity-50">
          <div className="h-11 w-11 flex items-center justify-center transition-transform active:scale-90">
            {sharing ? <Loader2 className="h-8 w-8 text-white animate-spin" /> : <Share2 className="h-8 w-8 text-white drop-shadow-lg" />}
          </div>
          <span className="text-white text-xs font-semibold drop-shadow">{post.shares + (sharing ? 1 : 0)}</span>
        </button>

        {/* Spin album art (TikTok-style music disc, on-brand) */}
        <div className="h-11 w-11 rounded-full bg-gradient-to-br from-emerald-700 to-emerald-900 border border-white/20 flex items-center justify-center animate-spin" style={{ animationDuration: '4s' }}>
          <Music className="h-4 w-4 text-gold" />
        </div>
      </div>

      {/* Bottom: user info + caption + actions (TikTok style) */}
      <div className="absolute bottom-0 left-0 right-16 p-4 z-20">
        <button onClick={onOpenProfile} className="flex items-center gap-2 mb-2">
          <span className="text-white font-bold text-base drop-shadow">@{post.user.handle}</span>
          {post.user.role === 'VERIFIED_USER' && (
            <span className="h-4 w-4 rounded-full bg-emerald-500 flex items-center justify-center">
              <svg viewBox="0 0 24 24" className="h-2.5 w-2.5 text-white fill-current"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>
            </span>
          )}
        </button>
        <p className="text-white text-sm leading-relaxed line-clamp-3 mb-2 drop-shadow">{post.caption}</p>
        <div className="flex items-center gap-3 text-white/80 text-xs">
          <span className="inline-flex items-center gap-1"><Music className="h-3 w-3" /> original sound — @{post.user.handle}</span>
        </div>
        <div className="flex items-center gap-3 mt-2 text-white/70 text-xs">
          <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" /> Accra</span>
          <span>{post.views.toLocaleString()} views</span>
        </div>
        <div className="flex gap-2 mt-3">
          <Button onClick={onOpenProfile} size="sm" variant="secondary" className="bg-white/15 backdrop-blur-md text-white border-0 hover:bg-white/25">
            <User className="h-3.5 w-3.5" /> Profile
          </Button>
          <Button onClick={onOpenProfile} size="sm" className="bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 text-white">
            Apply to Partner <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Comments panel */}
      {showComments && (
        <div
          className="absolute bottom-0 inset-x-0 bg-black/95 backdrop-blur-xl rounded-t-2xl z-40 max-h-[65%] flex flex-col"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between p-3 border-b border-white/10">
            <span className="text-white text-sm font-semibold">{comments.length} comment{comments.length !== 1 ? 's' : ''}</span>
            <button onClick={() => setShowComments(false)} className="text-white/60 hover:text-white p-1">
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-3 space-y-3 scrollbar-hide">
            {loadingComments ? (
              <div className="text-white/50 text-sm text-center py-4">Loading…</div>
            ) : comments.length === 0 ? (
              <div className="text-white/50 text-sm text-center py-4">No comments yet. Be the first!</div>
            ) : (
              comments.map(c => (
                <div key={c.id} className="flex gap-2">
                  <Avatar className="h-8 w-8 shrink-0">
                    <AvatarImage src={c.user.avatarUrl || undefined} />
                    <AvatarFallback className="text-[10px] bg-emerald-700 text-white">
                      {c.user.name.split(' ').map(n => n[0]).join('')}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex-1 min-w-0">
                    <div className="text-white/60 text-xs font-medium">@{c.user.handle}</div>
                    <div className="text-white text-sm break-words">{c.body}</div>
                  </div>
                </div>
              ))
            )}
          </div>
          <div className="p-3 border-t border-white/10 flex gap-2">
            <Input
              value={commentText}
              onChange={e => setCommentText(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submitComment() } }}
              placeholder="Add a comment…"
              className="bg-white/10 border-white/20 text-white placeholder:text-white/40 focus-visible:ring-emerald-500"
              autoComplete="off"
              maxLength={500}
            />
            <button
              onClick={submitComment}
              disabled={!commentText.trim() || submittingComment}
              className="h-10 w-10 shrink-0 rounded-full bg-gradient-to-br from-emerald-500 to-emerald-700 disabled:opacity-40 flex items-center justify-center text-white transition-transform active:scale-90"
              aria-label="Send comment"
            >
              {submittingComment ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </button>
          </div>
        </div>
      )}
    </>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// UploadModal — TikTok-style create post (on-brand emerald/gold)
// ─────────────────────────────────────────────────────────────────────────────

function UploadModal({ onClose, onUploaded }: { onClose: () => void; onUploaded: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [caption, setCaption] = useState('')
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState<string>('')
  const [dragOver, setDragOver] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const handleFile = (f: File | null) => {
    if (!f) return
    const isImage = f.type.startsWith('image/')
    const isVideo = f.type.startsWith('video/')
    if (!isImage && !isVideo) {
      toast.error('Please select an image or video file')
      return
    }
    if (f.size > 100 * 1024 * 1024) {
      toast.error('File too large (max 100 MB)')
      return
    }
    // Revoke previous preview URL to avoid memory leaks.
    if (preview) URL.revokeObjectURL(preview)
    setFile(f)
    setPreview(URL.createObjectURL(f))
  }

  // Drag-and-drop support (TikTok desktop upload style).
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const f = e.dataTransfer.files?.[0]
    if (f) handleFile(f)
  }

  const upload = async () => {
    if (!file || uploading) return
    setUploading(true)
    try {
      setProgress('Uploading media…')
      const formData = new FormData()
      formData.append('file', file)
      const upRes = await fetch('/api/posts/upload', { method: 'POST', body: formData })
      if (!upRes.ok) {
        const err = await upRes.json().catch(() => ({}))
        throw new Error(err.error || 'Upload failed')
      }
      const { url, type } = await upRes.json()

      setProgress('Publishing post…')
      await api('/api/posts', {
        method: 'POST',
        body: JSON.stringify({
          type,
          caption: caption.trim() || null,
          mediaUrls: [url],
          thumbnailUrl: type === 'video' ? url : null,
        }),
      })
      toast.success('Post published!')
      onUploaded()
    } catch (e) {
      toast.error((e as Error).message || 'Failed to publish')
    } finally {
      setUploading(false)
      setProgress('')
    }
  }

  // Clean up preview URL on unmount.
  useEffect(() => {
    return () => { if (preview) URL.revokeObjectURL(preview) }
  }, [preview])

  return (
    <div className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-zinc-900 border border-white/10 rounded-2xl w-full max-w-md max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-4 border-b border-white/10">
          <h2 className="text-white font-semibold text-lg">New Post</h2>
          <button onClick={onClose} disabled={uploading} className="text-white/60 hover:text-white p-1 disabled:opacity-50">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {/* File picker / preview with drag-and-drop */}
          {!preview ? (
            <div
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
              className={cn(
                'w-full aspect-[9/16] max-h-64 rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-3 transition-colors cursor-pointer',
                dragOver ? 'border-emerald-500 bg-emerald-500/5' : 'border-white/20 hover:border-emerald-500/50',
              )}
            >
              <div className="h-14 w-14 rounded-full bg-emerald-500/10 flex items-center justify-center">
                <Camera className="h-7 w-7 text-emerald-400" />
              </div>
              <div className="text-center">
                <div className="text-white font-medium text-sm">Tap to upload</div>
                <div className="text-white/50 text-xs mt-0.5">or drag & drop</div>
                <div className="text-white/30 text-[10px] mt-1">Photos or videos up to 100 MB</div>
              </div>
            </div>
          ) : (
            <div className="relative rounded-xl overflow-hidden bg-black aspect-[9/16] max-h-64">
              {file?.type.startsWith('video/') ? (
                <video src={preview} className="w-full h-full object-contain" controls muted playsInline />
              ) : (
                <img src={preview} alt="Preview" className="w-full h-full object-contain" />
              )}
              {/* Replace button (TikTok-style "Switch") */}
              <button
                onClick={() => inputRef.current?.click()}
                disabled={uploading}
                className="absolute top-2 left-2 h-8 px-3 rounded-full bg-black/60 backdrop-blur flex items-center gap-1.5 text-white hover:bg-black/80 text-xs font-medium disabled:opacity-50"
              >
                <Camera className="h-3.5 w-3.5" /> Switch
              </button>
              {/* Remove button */}
              <button
                onClick={() => { if (preview) URL.revokeObjectURL(preview); setFile(null); setPreview(null) }}
                disabled={uploading}
                className="absolute top-2 right-2 h-8 w-8 rounded-full bg-black/60 backdrop-blur flex items-center justify-center text-white hover:bg-black/80 disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
              {/* File info badge */}
              {file && (
                <div className="absolute bottom-2 left-2 bg-black/60 backdrop-blur rounded-full px-2.5 py-1 text-white/80 text-[10px] font-medium">
                  {(file.size / 1024 / 1024).toFixed(1)} MB · {file.type.startsWith('video/') ? 'Video' : 'Photo'}
                </div>
              )}
            </div>
          )}

          <input
            ref={inputRef}
            type="file"
            accept="image/*,video/*"
            className="hidden"
            onChange={(e) => handleFile(e.target.files?.[0] || null)}
          />

          {/* Caption */}
          <div>
            <Input
              value={caption}
              onChange={e => setCaption(e.target.value)}
              placeholder="Write a caption…"
              className="bg-white/5 border-white/10 text-white placeholder:text-white/40 focus-visible:ring-emerald-500"
              maxLength={500}
              disabled={uploading}
            />
            <div className="text-white/40 text-[10px] mt-1 text-right">{caption.length}/500</div>
          </div>

          {/* Upload button */}
          <Button
            onClick={upload}
            disabled={!file || uploading}
            className="w-full h-11 bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 text-white"
          >
            {uploading ? (
              <><Loader2 className="h-4 w-4 animate-spin" /> {progress || 'Uploading…'}</>
            ) : (
              <><Film className="h-4 w-4" /> Publish</>
            )}
          </Button>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// ShareOption — TikTok-style share sheet icon button
// ─────────────────────────────────────────────────────────────────────────────

function ShareOption({ icon: Icon, label, color, onClick }: {
  icon: typeof Heart
  label: string
  color: string
  onClick: () => void
}) {
  return (
    <button
      onClick={onClick}
      className="flex flex-col items-center gap-2 active:scale-90 transition-transform"
    >
      <div className={cn('h-12 w-12 rounded-full flex items-center justify-center', color)}>
        <Icon className="h-5 w-5" />
      </div>
      <span className="text-white/70 text-[11px] font-medium text-center leading-tight">{label}</span>
    </button>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// ShareSheet — TikTok-style share sheet (rendered at DiscoveryView level
// so it persists even if the FeedCard unmounts during a post swap).
// ─────────────────────────────────────────────────────────────────────────────

function ShareSheet({ post, onClose }: { post: Post; onClose: () => void }) {
  const [copied, setCopied] = useState(false)

  const copyLink = async () => {
    const shareUrl = `${window.location.origin}/?post=${post.id}`
    try {
      await navigator.clipboard.writeText(shareUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
      toast.success('Link copied to clipboard')
    } catch {
      const tmp = document.createElement('input')
      tmp.value = shareUrl
      document.body.appendChild(tmp)
      tmp.select()
      try { document.execCommand('copy'); setCopied(true); setTimeout(() => setCopied(false), 2000); toast.success('Link copied') }
      catch { toast.error('Could not copy link') }
      document.body.removeChild(tmp)
    }
  }

  const nativeShare = async () => {
    const shareUrl = `${window.location.origin}/?post=${post.id}`
    const shareData = {
      title: post.caption || 'Coterie post',
      text: post.caption || `Check out @${post.user.handle}'s post on Coterie`,
      url: shareUrl,
    }
    if (navigator.share) {
      try { await navigator.share(shareData) } catch { /* user cancelled */ }
    } else {
      copyLink()
    }
  }

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm flex items-end"
      onClick={onClose}
    >
      <div
        className="w-full bg-zinc-900 rounded-t-2xl border-t border-white/10 p-4 pb-8 animate-[slideUp_0.25s_ease-out]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Handle bar */}
        <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mb-4" />

        <div className="flex items-center gap-2 mb-4">
          <Avatar className="h-8 w-8">
            <AvatarImage src={post.user.avatarUrl || undefined} />
            <AvatarFallback className="bg-emerald-700 text-white text-xs">
              {post.user.name.split(' ').map(n => n[0]).join('')}
            </AvatarFallback>
          </Avatar>
          <span className="text-white text-sm font-medium truncate">@{post.user.handle}&apos;s post</span>
        </div>

        {/* Share options grid (TikTok-style) */}
        <div className="grid grid-cols-4 gap-3 mb-4">
          <ShareOption icon={MessageIcon} label="Message" color="bg-emerald-500/20 text-emerald-400" onClick={() => { onClose(); toast.info('Open Messages to share via chat') }} />
          <ShareOption icon={UsersIcon} label="Partners" color="bg-gold/20 text-gold" onClick={() => { onClose(); toast.info('Share with your partners') }} />
          <ShareOption icon={Link2} label={copied ? 'Copied!' : 'Copy Link'} color="bg-sky-500/20 text-sky-400" onClick={copyLink} />
          <ShareOption icon={Share2} label="More" color="bg-violet-500/20 text-violet-400" onClick={nativeShare} />
        </div>

        {/* Cancel button */}
        <button
          onClick={onClose}
          className="w-full py-3 rounded-xl bg-white/5 hover:bg-white/10 text-white text-sm font-medium transition-colors"
        >
          Cancel
        </button>
      </div>
    </div>
  )
}
