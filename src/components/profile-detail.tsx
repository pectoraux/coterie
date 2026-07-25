'use client'

import { useState, useEffect, useRef } from 'react'
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription,
} from '@/components/ui/sheet'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Stars } from '@/components/stars'
import { VerificationChip, VerifiedShield, CATEGORY_LABEL } from '@/components/verification'
import { fmtMoney } from '@/lib/domain'
import { useApp, api } from '@/lib/store'
import { toast } from 'sonner'
import type { Profile } from '@/lib/types'
import {
  MapPin, Users, MessageSquare, Zap, ShieldCheck, Lock,
  CheckCircle2, Send, Sparkles, Handshake, Star, Heart, Play, MessageCircle, X, ChevronLeft, ChevronRight, Share2,
} from 'lucide-react'
import { cn } from '@/lib/utils'

export function ProfileDetail({ profile, open: openProp, onClose }: { profile: Profile; open?: boolean; onClose?: () => void }) {
  const { selectedProfileId, openProfile, bumpRefresh } = useApp()
  const open = openProp !== undefined ? openProp : !!selectedProfileId
  const [applying, setApplying] = useState(false)
  const [done, setDone] = useState(false)

  // form state
  const [duration, setDuration] = useState<'monthly' | 'yearly'>('monthly')
  const [slots, setSlots] = useState(1)
  const [exclusiveAll, setExclusiveAll] = useState(false)
  const [offeredPrice, setOfferedPrice] = useState<string>('')
  const [message, setMessage] = useState('')

  const verifiedCount = profile.owner.verifications.filter((v) => v.status === 'verified').length
  const basePrice = duration === 'monthly' ? profile.monthlyPrice : profile.yearlyPrice
  const price = offeredPrice ? parseFloat(offeredPrice) : basePrice
  const total = price * slots

  const reset = () => {
    setApplying(false)
    setDone(false)
    setDuration('monthly')
    setSlots(1)
    setExclusiveAll(false)
    setOfferedPrice('')
    setMessage('')
  }

  const submit = async () => {
    setApplying(true)
    try {
      await api('/api/applications', {
        method: 'POST',
        body: JSON.stringify({
          profileId: profile.id,
          duration,
          slotsRequested: slots,
          exclusiveAll,
          offeredPrice: offeredPrice ? parseFloat(offeredPrice) : null,
          message: message || null,
        }),
      })
      setDone(true)
      bumpRefresh()
      toast.success('Application submitted', { description: `${profile.owner.name} will review your request.` })
    } catch (e: unknown) {
      toast.error((e as Error).message || 'Failed to submit')
    } finally {
      setApplying(false)
    }
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          reset()
          if (onClose) onClose()
          else openProfile('')
        }
      }}
    >
      <SheetContent side="right" className="w-full sm:max-w-lg lg:max-w-xl p-0 overflow-y-auto">
        {/* Cover — pt-6 ensures the cover (and the avatar pulled up over it)
            never gets clipped by the top edge of the sheet. */}
        <div className="relative h-44 bg-gradient-to-br from-emerald-700 via-emerald-600 to-emerald-900 mt-6">
          <div className="absolute inset-0 bg-grid opacity-30" />
          <div className="absolute -right-8 -top-8 h-32 w-32 rounded-full bg-gold/20 blur-3xl" />
          {profile.aiScore >= 75 && (
            <span className="absolute top-4 right-4 inline-flex items-center gap-1 rounded-full bg-gold/90 text-gold-foreground px-2.5 py-1 text-xs font-bold shadow">
              <Zap className="h-3.5 w-3.5" /> AI Match {profile.aiScore}
            </span>
          )}
        </div>

        <div className="px-5 pb-6 -mt-10 pt-2">
          <div className="flex items-end gap-3">
            <Avatar className="h-20 w-20 border-4 border-background shadow-lg shrink-0">
              <AvatarImage src={profile.owner.avatarUrl || undefined} alt={profile.owner.name} />
              <AvatarFallback className="bg-emerald-100 text-emerald-700 text-lg">
                {profile.owner.name.split(' ').map((n) => n[0]).join('')}
              </AvatarFallback>
            </Avatar>
            <div className="flex-1 min-w-0 pb-1">
              {verifiedCount > 0 && <VerifiedShield count={verifiedCount} />}
            </div>
          </div>

          <SheetHeader className="mt-3 space-y-1 text-left">
            <SheetTitle className="text-xl">{profile.owner.name}</SheetTitle>
            <SheetDescription className="text-sm">@{profile.owner.handle} · {profile.tagline}</SheetDescription>
          </SheetHeader>

          {/* Stats */}
          <div className="grid grid-cols-4 gap-2 mt-4" role="list" aria-label="Profile statistics">
            <Stat icon={MapPin} label="Distance" value={`${profile.distanceKm}km`} />
            <Stat icon={Users} label="Partners" value={`${profile.activePartners}/${profile.maxPartners}`} />
            <Stat icon={Star} label="Rating" value={profile.ratingAvg.toFixed(1)} />
            <Stat icon={MessageSquare} label="Response" value={`${Math.round(profile.responseRate * 100)}%`} />
          </div>

          {/* Pricing */}
          <div className="grid grid-cols-2 gap-2 mt-4">
            <PriceCard active={duration === 'monthly'} onClick={() => setDuration('monthly')} label="Monthly" price={profile.monthlyPrice} />
            <PriceCard active={duration === 'yearly'} onClick={() => setDuration('yearly')} label="Yearly" price={profile.yearlyPrice} sub="paid monthly to owner" />
          </div>

          {/* About */}
          <div className="mt-4">
            <h4 className="text-sm font-semibold mb-1.5">About</h4>
            <p className="text-sm text-muted-foreground leading-relaxed">{profile.description}</p>
          </div>

          {/* Verifications */}
          <div className="mt-4">
            <h4 className="text-sm font-semibold mb-2 flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-emerald-500" /> Verifications
            </h4>
            <div className="flex flex-wrap gap-1.5">
              {profile.owner.verifications.map((v) => (
                <VerificationChip key={v.category} category={v.category} status={v.status} value={v.value} size="md" />
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground mt-2">
              {profile.owner.verifications.filter(v=>v.status==='verified').length} of 6 categories verified. Only status is shown — medical reports stay private.
            </p>
          </div>

          <Separator className="my-5" />

          {/* TikTok-style tabs: Content / Subscribers / Subscribees */}
          <ProfileTabs profileId={profile.id} ownerId={profile.ownerId} />

          <Separator className="my-5" />

          {/* Apply flow */}
          {done ? (
            <div className="text-center py-8 space-y-3">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-500">
                <CheckCircle2 className="h-7 w-7" />
              </div>
              <div>
                <h3 className="font-semibold">Application sent</h3>
                <p className="text-sm text-muted-foreground mt-1">
                  {profile.owner.name} will decide to accept, reject, or counter your offer. You’ll be notified.
                </p>
              </div>
              <Button variant="outline" onClick={() => { reset(); openProfile('') }}>Close</Button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <Handshake className="h-5 w-5 text-primary" />
                <h3 className="font-semibold">Apply to Partner</h3>
              </div>
              <p className="text-xs text-muted-foreground -mt-2">
                You won’t be charged yet. The profile owner reviews every application.
              </p>

              {/* Duration */}
              <div className="space-y-1.5">
                <Label className="text-xs">Duration</Label>
                <RadioGroup value={duration} onValueChange={(v) => setDuration(v as 'monthly' | 'yearly')} className="grid grid-cols-2 gap-2">
                  <RadioCard value="monthly" label="Monthly" desc="Renews every 30 days" />
                  <RadioCard value="yearly" label="Yearly" desc="Owner paid monthly" />
                </RadioGroup>
              </div>

              {/* Slots */}
              <div className="space-y-1.5">
                <Label className="text-xs">Slots requested</Label>
                <div className="flex items-center gap-2">
                  <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label="Decrease slots" onClick={() => setSlots((s) => Math.max(1, s - 1))}>
                    <span aria-hidden="true">−</span>
                  </Button>
                  <Input value={slots} onChange={(e) => setSlots(Math.max(1, parseInt(e.target.value) || 1))} className="w-16 text-center" aria-label="Number of slots" />
                  <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label="Increase slots" onClick={() => setSlots((s) => s + 1)}>
                    <span aria-hidden="true">+</span>
                  </Button>
                  <span className="text-xs text-muted-foreground ml-1">
                    {profile.exclusivityOpen ? `${profile.slotsRemaining} remaining (hidden to you)` : 'Exclusivity closed'}
                  </span>
                </div>
              </div>

              {/* Exclusivity */}
              <div className="flex items-start justify-between gap-3 rounded-lg border border-border p-3">
                <div className="flex items-start gap-2.5">
                  <Lock className="h-4 w-4 mt-0.5 text-gold" />
                  <div>
                    <div className="text-sm font-medium">Request all remaining slots</div>
                    <div className="text-xs text-muted-foreground">Guarantee exclusivity. The owner decides whether to grant all or some.</div>
                  </div>
                </div>
                <Switch checked={exclusiveAll} onCheckedChange={setExclusiveAll} />
              </div>

              {/* Haggling */}
              {profile.hagglingEnabled && (
                <div className="space-y-1.5">
                  <Label className="text-xs flex items-center gap-1.5">
                    <Sparkles className="h-3 w-3 text-gold" /> Negotiated price (optional)
                    <Badge variant="secondary" className="text-[10px]">Haggling enabled</Badge>
                  </Label>
                  <Input
                    type="number"
                    value={offeredPrice}
                    onChange={(e) => setOfferedPrice(e.target.value)}
                    placeholder={`Default ${fmtMoney(basePrice)}`}
                  />
                  <p className="text-[11px] text-muted-foreground">Propose a lower price. The owner may accept, reject, or counter.</p>
                </div>
              )}

              {/* Message */}
              <div className="space-y-1.5">
                <Label className="text-xs">Message (optional)</Label>
                <Textarea
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Introduce yourself and why you'd be a great partner…"
                  rows={3}
                />
              </div>

              {/* Summary */}
              <div className="rounded-lg bg-muted/50 p-3 space-y-1">
                <Row label={`${duration === 'monthly' ? 'Monthly' : 'Yearly'} rate`} value={fmtMoney(price)} />
                <Row label="Slots" value={`× ${slots}`} />
                <Separator className="my-1" />
                <Row label="Total" value={fmtMoney(total)} bold />
                <p className="text-[11px] text-muted-foreground pt-1">
                  Split automatically: platform fee · partner upkeep (withdrawable) · reserve · escrow.
                </p>
              </div>

              <Button onClick={submit} disabled={applying} className="w-full h-11">
                {applying ? 'Submitting…' : <>Submit Application <Send className="h-4 w-4" /></>}
              </Button>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

function Stat({ icon: Icon, label, value }: { icon: typeof MapPin; label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-2 text-center">
      <Icon className="h-3.5 w-3.5 mx-auto text-muted-foreground" />
      <div className="text-sm font-semibold mt-0.5">{value}</div>
      <div className="text-[10px] text-muted-foreground">{label}</div>
    </div>
  )
}

function PriceCard({ active, onClick, label, price, sub }: { active: boolean; onClick: () => void; label: string; price: number; sub?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border hover:border-primary/40'
      )}
    >
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold">{fmtMoney(price)}</div>
      {sub && <div className="text-[10px] text-muted-foreground">{sub}</div>}
    </button>
  )
}

function RadioCard({ value, label, desc }: { value: string; label: string; desc: string }) {
  return (
    <Label htmlFor={`r-${value}`} className={cn('flex items-start gap-2 rounded-lg border border-border p-3 cursor-pointer hover:border-primary/40 has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:checked]:ring-1 has-[:checked]:ring-primary')}>
      <RadioGroupItem value={value} id={`r-${value}`} className="mt-0.5" />
      <div>
        <div className="text-sm font-medium">{label}</div>
        <div className="text-[11px] text-muted-foreground">{desc}</div>
      </div>
    </Label>
  )
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={cn('flex items-center justify-between text-sm', bold && 'font-semibold')}>
      <span className="text-muted-foreground">{label}</span>
      <span>{value}</span>
    </div>
  )
}



function ProfileTabs({ profileId, ownerId }: { profileId: string; ownerId: string }) {
  const [tab, setTab] = useState<'content' | 'subscribers' | 'subscribees'>('content')
  const [posts, setPosts] = useState<any[]>([])
  const [subscribers, setSubscribers] = useState<any[]>([])
  const [subscribees, setSubscribees] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.all([
      api<{ posts: any[] }>(`/api/profiles/${profileId}/posts`).catch(() => ({ posts: [] })),
      api<{ subscribed: any[]; holders: any[] }>('/api/partnerships').catch(() => ({ subscribed: [], holders: [] })),
    ]).then(([postsRes, partnersRes]) => {
      setPosts(postsRes.posts)
      setSubscribers(partnersRes.subscribed.filter((p: any) => p.ownerId === ownerId))
      setSubscribees(partnersRes.subscribed.filter((p: any) => p.holderId === ownerId))
    }).finally(() => setLoading(false))
  }, [profileId, ownerId])

  return (
    <div>
      <div className="flex border-b border-border">
        {[{id:'content',label:`${posts.length} Content`},{id:'subscribers',label:`${subscribers.length} Subscribers`},{id:'subscribees',label:`${subscribees.length} Subscriptions`}].map(t => (
          <button key={t.id} onClick={() => setTab(t.id as any)} className={cn('flex-1 py-2 text-xs font-semibold text-center relative', tab === t.id ? 'text-foreground' : 'text-muted-foreground')}>
            {t.label}{tab === t.id && <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-8 h-0.5 bg-foreground rounded-full" />}
          </button>
        ))}
      </div>
      <div className="mt-3">
        {loading ? <div className="grid grid-cols-3 gap-1">{[0,1,2].map(i => <div key={i} className="aspect-[3/4] bg-muted animate-pulse rounded" />)}</div>
        : tab === 'content' ? <ContentTab posts={posts} />
        : tab === 'subscribers' ? <PartnersList partnerships={subscribers} role="holder" />
        : <PartnersList partnerships={subscribees} role="owner" />}
      </div>
      <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"><Lock className="h-3 w-3" /><span>Tab visibility: public</span></div>
    </div>
  )
}

function ContentTab({ posts }: { posts: any[] }) {
  const [viewingPost, setViewingPost] = useState<any | null>(null)
  if (posts.length === 0) return <div className="text-center py-8 text-muted-foreground text-sm">No content yet.</div>
  return (
    <>
      <div className="grid grid-cols-3 gap-1">
        {posts.map((post: any) => (
          <button key={post.id} type="button" onClick={() => setViewingPost(post)} className="relative aspect-[3/4] rounded-md overflow-hidden bg-muted group cursor-pointer block w-full">
            {post.type === 'video' ? <video src={post.mediaUrls[0]} className="w-full h-full object-cover" muted playsInline /> : <img src={post.mediaUrls[0]} alt={post.caption || ''} className="w-full h-full object-cover" />}
            <div className="absolute inset-0 bg-black/0 group-hover:bg-black/40 transition-colors flex items-center justify-center"><div className="opacity-0 group-hover:opacity-100 transition-opacity flex gap-3 text-white text-xs"><span className="flex items-center gap-1"><Heart className="h-3 w-3" /> {(post.likes / 1000).toFixed(1)}k</span><span className="flex items-center gap-1"><MessageCircle className="h-3 w-3" /> {post.comments}</span></div></div>
            {post.type === 'video' && <div className="absolute top-1 right-1 bg-black/50 rounded px-1 py-0.5"><Play className="h-2 w-2 text-white fill-white" /></div>}
            <div className="absolute bottom-1 left-1 text-white/30 text-[7px] font-bold rotate-[-90deg] origin-bottom-left">@{post.user?.handle || 'coterie'}</div>
          </button>
        ))}
      </div>
      {viewingPost && <PostViewer post={viewingPost} allPosts={posts} onClose={() => setViewingPost(null)} onNavigate={(p) => setViewingPost(p)} />}
    </>
  )
}

function PostViewer({ post, allPosts, onClose, onNavigate }: { post: any; allPosts: any[]; onClose: () => void; onNavigate: (p: any) => void }) {
  const [liked, setLiked] = useState(false)
  const [showComments, setShowComments] = useState(false)
  const [commentText, setCommentText] = useState('')
  const [comments, setComments] = useState<any[]>([])
  const [loadingComments, setLoadingComments] = useState(false)
  const idx = allPosts.findIndex(p => p.id === post.id)
  const isVideo = post.type === 'video'

  const loadComments = async () => { setLoadingComments(true); try { const d = await api<{ comments: any[] }>(`/api/posts/${post.id}/comments`); setComments(d.comments) } catch {} finally { setLoadingComments(false) } }
  const submitComment = async () => { if (!commentText.trim()) return; try { const d = await api<{ comment: any }>(`/api/posts/${post.id}/comments`, { method: 'POST', body: JSON.stringify({ body: commentText }) }); setComments(p => [d.comment, ...p]); setCommentText(''); toast.success('Comment posted') } catch { toast.error('Failed') } }
  const handleShare = async () => { try { await api(`/api/posts/${post.id}/share`, { method: 'POST' }); toast.success('Link copied!'); if (navigator.share) navigator.share({ title: post.caption || 'Coterie' }).catch(() => {}); else navigator.clipboard?.writeText(window.location.href).catch(() => {}) } catch { toast.error('Share failed') } }

  return (
    <div className="fixed inset-0 z-50 bg-black flex items-center justify-center">
      <button onClick={onClose} className="absolute top-4 right-4 z-30 h-10 w-10 rounded-full bg-black/50 backdrop-blur flex items-center justify-center text-white hover:bg-black/70"><X className="h-5 w-5" /></button>
      <div className="relative w-full max-w-md h-full">
        {isVideo ? <video src={post.mediaUrls[0]} className="absolute inset-0 w-full h-full object-cover" autoPlay loop muted playsInline /> : <img src={post.mediaUrls[0]} alt={post.caption || ''} className="absolute inset-0 w-full h-full object-cover" />}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/30 pointer-events-none" />
        <div className="absolute top-1/2 right-4 -translate-y-1/2 rotate-[-90deg] origin-right pointer-events-none"><div className="flex items-center gap-1.5 text-white/20 text-sm font-bold"><Sparkles className="h-3 w-3" /><span>@{post.user?.handle || 'coterie'} · Coterie</span></div></div>
        {idx > 0 && <button onClick={() => onNavigate(allPosts[idx - 1])} className="absolute left-2 top-1/2 -translate-y-1/2 z-20 h-10 w-10 rounded-full bg-black/40 backdrop-blur flex items-center justify-center text-white hover:bg-black/60"><ChevronLeft className="h-5 w-5" /></button>}
        {idx < allPosts.length - 1 && <button onClick={() => onNavigate(allPosts[idx + 1])} className="absolute right-2 top-1/2 -translate-y-1/2 z-20 h-10 w-10 rounded-full bg-black/40 backdrop-blur flex items-center justify-center text-white hover:bg-black/60"><ChevronRight className="h-5 w-5" /></button>}
        <div className="absolute top-0 inset-x-0 p-4"><div className="flex items-center gap-3"><Avatar className="h-10 w-10 border-2 border-white/50"><AvatarImage src={post.user?.avatarUrl || undefined} /><AvatarFallback className="bg-emerald-700 text-white text-xs">{post.user?.name?.split(' ').map((n: string) => n[0]).join('')}</AvatarFallback></Avatar><div className="text-left"><div className="text-white font-semibold text-sm">{post.user?.name} <span className="text-white/60 text-xs">@{post.user?.handle}</span></div><div className="text-white/70 text-xs">{post.caption}</div></div></div></div>
        <div className="absolute right-3 bottom-28 flex flex-col gap-4 z-20">
          <button onClick={() => { setLiked(!liked); api(`/api/posts/${post.id}/like`, { method: 'POST' }).catch(() => {}) }} className="flex flex-col items-center gap-1"><div className="h-11 w-11 flex items-center justify-center"><Heart className={cn('h-8 w-8', liked ? 'text-emerald-400 fill-emerald-500 scale-110' : 'text-white drop-shadow-lg')} /></div><span className="text-white text-xs font-medium">{(post.likes + (liked ? 1 : 0)).toLocaleString()}</span></button>
          <button onClick={() => { setShowComments(true); loadComments() }} className="flex flex-col items-center gap-1"><div className="h-11 w-11 rounded-full bg-black/30 backdrop-blur-md flex items-center justify-center"><MessageCircle className="h-6 w-6 text-white" /></div><span className="text-white text-xs font-medium">{post.comments}</span></button>
          <button onClick={handleShare} className="flex flex-col items-center gap-1"><div className="h-11 w-11 rounded-full bg-black/30 backdrop-blur-md flex items-center justify-center"><Share2 className="h-6 w-6 text-white" /></div><span className="text-white text-xs font-medium">{post.shares}</span></button>
        </div>
        <div className="absolute bottom-0 inset-x-0 p-4"><div className="pr-16 mb-3"><p className="text-white text-sm line-clamp-2">{post.caption}</p><div className="flex gap-3 mt-1 text-white/70 text-xs"><span>{post.views.toLocaleString()} views</span></div></div></div>
        {showComments && (
          <div className="absolute bottom-0 inset-x-0 bg-black/95 backdrop-blur-xl rounded-t-2xl z-30 max-h-[60%] flex flex-col">
            <div className="flex items-center justify-between p-3 border-b border-white/10"><span className="text-white text-sm font-semibold">{comments.length} Comments</span><button onClick={() => setShowComments(false)} className="text-white/60"><X className="h-5 w-5" /></button></div>
            <div className="flex-1 overflow-y-auto p-3 space-y-3 scrollbar-hide">{loadingComments ? <div className="text-white/50 text-sm text-center py-4">Loading…</div> : comments.length === 0 ? <div className="text-white/50 text-sm text-center py-4">No comments</div> : comments.map(c => <div key={c.id} className="flex gap-2"><Avatar className="h-7 w-7 shrink-0"><AvatarImage src={c.user?.avatarUrl || undefined} /><AvatarFallback className="text-[10px] bg-emerald-700 text-white">{c.user?.name?.split(' ').map((n: string) => n[0]).join('')}</AvatarFallback></Avatar><div><div className="text-white/60 text-xs">@{c.user?.handle}</div><div className="text-white text-sm">{c.body}</div></div></div>)}</div>
            <div className="p-3 border-t border-white/10 flex gap-2"><Input value={commentText} onChange={e => setCommentText(e.target.value)} onKeyDown={e => e.key === 'Enter' && submitComment()} placeholder="Add a comment…" className="bg-white/10 border-white/20 text-white" /><Button size="icon" onClick={submitComment} disabled={!commentText.trim()} className="bg-emerald-600"><Send className="h-4 w-4" /></Button></div>
          </div>
        )}
      </div>
    </div>
  )
}

function PartnersList({ partnerships, role }: { partnerships: any[]; role: string }) {
  if (partnerships.length === 0) return <div className="text-center py-8 text-muted-foreground text-sm">No {role === 'holder' ? 'subscribers' : 'subscriptions'} yet.</div>
  return <div className="space-y-2">{partnerships.map((p: any) => { const person = role === 'holder' ? p.holder : p.owner; return (<div key={p.id} className="flex items-center gap-3 p-2 rounded-lg hover:bg-accent/50"><Avatar className="h-9 w-9"><AvatarImage src={person?.avatarUrl || undefined} /><AvatarFallback className="text-xs">{person?.name?.split(' ').map((n: string) => n[0]).join('')}</AvatarFallback></Avatar><div className="flex-1 min-w-0"><div className="text-sm font-medium truncate">{person?.name}</div><div className="text-xs text-muted-foreground truncate">@{person?.handle}</div></div><Badge variant="outline" className="text-[10px] capitalize">{p.duration}</Badge></div>) })}</div>
}
