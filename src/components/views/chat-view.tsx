'use client'

import { useEffect, useRef, useState } from 'react'
import { useApp, api } from '@/lib/store'
import { DesktopHeader } from '@/components/app-shell'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { timeAgo } from '@/lib/domain'
import { toast } from 'sonner'
import type { Conversation, Message } from '@/lib/types'
import {
  ArrowLeft, Send, Image as ImageIcon, Video, Phone, ShieldCheck,
  MessageCircle,
} from 'lucide-react'
import { cn } from '@/lib/utils'

type ChatMessage = Message & { mine: boolean }

interface ChatError {
  conversations: string | null
  messages: string | null
}

const POLL_BASE_MS = 3000
const POLL_MAX_MS = 30_000

export function ChatView() {
  const { selectedConversationId, openConversation, refreshKey, bumpRefresh } = useApp()
  const [activeId, setActiveId] = useState<string | null>(selectedConversationId)
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loadingList, setLoadingList] = useState(true)
  const [loadingMsgs, setLoadingMsgs] = useState(false)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [reconnecting, setReconnecting] = useState(false)
  const [errors, setErrors] = useState<ChatError>({ conversations: null, messages: null })
  const messagesEndRef = useRef<HTMLDivElement>(null)

  // Load conversation list, keyed off refreshKey
  useEffect(() => {
    let cancelled = false
    setLoadingList(true)
    setErrors((e) => ({ ...e, conversations: null }))
    api<{ conversations: Conversation[] }>('/api/conversations')
      .then((r) => {
        if (cancelled) return
        setConversations(r.conversations)
      })
      .catch((e) => {
        if (cancelled) return
        const msg = (e as Error).message || 'Couldn\'t load conversations.'
        setErrors((prev) => ({ ...prev, conversations: msg }))
        toast.error(msg)
      })
      .finally(() => !cancelled && setLoadingList(false))
    return () => { cancelled = true }
  }, [refreshKey])

  // Load messages when a conversation is open + poll with exponential backoff
  // on network failures (3s → 6s → 12s → 24s capped at 30s, reset on success).
  useEffect(() => {
    if (!activeId) {
      setMessages([])
      setErrors((e) => ({ ...e, messages: null }))
      return
    }
    let cancelled = false
    let failureStreak = 0
    let timer: ReturnType<typeof setTimeout> | null = null

    const scheduleNext = (delayMs: number) => {
      if (cancelled) return
      timer = setTimeout(load, delayMs)
    }

    const load = () => {
      if (cancelled) return
      api<{ messages: ChatMessage[] }>(
        `/api/messages?conversationId=${encodeURIComponent(activeId)}`
      )
        .then((r) => {
          if (cancelled) return
          setMessages(r.messages)
          failureStreak = 0
          setReconnecting(false)
          setErrors((e) => ({ ...e, messages: null }))
          scheduleNext(POLL_BASE_MS)
        })
        .catch(() => {
          if (cancelled) return
          failureStreak += 1
          setReconnecting(true)
          setErrors((e) => ({ ...e, messages: 'Reconnecting…' }))
          const next = Math.min(POLL_MAX_MS, POLL_BASE_MS * 2 ** failureStreak)
          scheduleNext(next)
        })
    }

    setLoadingMsgs(true)
    load()
    const stop = setTimeout(() => setLoadingMsgs(false), 350)
    return () => {
      cancelled = true
      clearTimeout(stop)
      if (timer) clearTimeout(timer)
    }
  }, [activeId])

  // Auto-scroll to bottom when new messages arrive
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length])

  const activeConv = conversations.find((c) => c.id === activeId)

  const openConv = (id: string) => {
    setActiveId(id)
    openConversation(id)
  }

  const backToList = () => setActiveId(null)

  const send = async () => {
    const body = draft.trim()
    if (!body || !activeId || sending) return
    setDraft('')
    setSending(true)
    const tempId = `temp-${Date.now()}`
    const optimistic: ChatMessage = {
      id: tempId,
      conversationId: activeId,
      senderId: 'me',
      body,
      kind: 'text',
      createdAt: new Date().toISOString(),
      mine: true,
    }
    setMessages((m) => [...m, optimistic])
    try {
      await api<{ message: ChatMessage }>('/api/messages', {
        method: 'POST',
        body: JSON.stringify({ conversationId: activeId, body, kind: 'text' }),
      })
      // Refetch to replace the optimistic bubble with the real one (and pick up the reply later via polling)
      const r = await api<{ messages: ChatMessage[] }>(
        `/api/messages?conversationId=${encodeURIComponent(activeId)}`
      )
      setMessages(r.messages)
      bumpRefresh()
    } catch (e: unknown) {
      toast.error((e as Error).message)
      setMessages((m) => m.filter((msg) => msg.id !== tempId))
    } finally {
      setSending(false)
    }
  }

  const featureToast = (label: string) =>
    toast('Feature available to active partners', { description: label })

  return (
    <>
      <DesktopHeader
        title="Messages"
        subtitle="Private channel between you and your partners"
      />
      <div className="flex h-[calc(100dvh-9.5rem)] md:h-[calc(100dvh-4rem)] overflow-hidden">
        {/* Conversation list */}
        <aside
          className={cn(
            'w-full sm:w-72 sm:border-r border-border flex-col',
            activeId ? 'hidden sm:flex' : 'flex'
          )}
          aria-label="Conversations"
        >
          <div className="px-3 py-3 border-b border-border">
            <div className="flex items-center gap-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-2 text-[11px] text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>End-to-end private. Only active partners have access.</span>
            </div>
          </div>
          <ScrollArea className="flex-1 min-h-0">
            <div className="px-2 py-2 space-y-1">
              {loadingList ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="flex items-center gap-3 rounded-lg p-2">
                    <Skeleton className="h-10 w-10 rounded-full" />
                    <div className="flex-1 space-y-1.5">
                      <Skeleton className="h-3 w-24" />
                      <Skeleton className="h-3 w-40" />
                    </div>
                  </div>
                ))
              ) : errors.conversations ? (
                <div className="text-center py-10 px-4" role="alert">
                  <MessageCircle className="h-8 w-8 mx-auto mb-2 text-muted-foreground/40" aria-hidden="true" />
                  <p className="text-sm font-medium text-foreground">Couldn&rsquo;t load conversations</p>
                  <p className="text-xs text-muted-foreground mt-1">{errors.conversations}</p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-3"
                    onClick={() => bumpRefresh()}
                  >
                    Try again
                  </Button>
                </div>
              ) : conversations.length === 0 ? (
                <div className="text-center py-10 px-4">
                  <MessageCircle className="h-8 w-8 mx-auto mb-2 text-muted-foreground/40" aria-hidden="true" />
                  <p className="text-sm text-muted-foreground">No conversations yet.</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Messages open once a partnership is active.
                  </p>
                </div>
              ) : (
                conversations.map((c) => {
                  const active = c.id === activeId
                  return (
                    <button
                      key={c.id}
                      onClick={() => openConv(c.id)}
                      aria-current={active ? 'true' : undefined}
                      aria-label={`Open conversation with ${c.partner.name}`}
                      className={cn(
                        'w-full flex items-center gap-3 rounded-lg p-2 text-left transition-colors min-h-[56px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        active ? 'bg-accent' : 'hover:bg-accent/60'
                      )}
                    >
                      <Avatar className="h-10 w-10 shrink-0">
                        {c.partner.avatarUrl ? <AvatarImage src={c.partner.avatarUrl} alt={`${c.partner.name} avatar`} /> : null}
                        <AvatarFallback className="bg-muted text-xs">
                          {c.partner.name.split(' ').map((n) => n[0]).join('')}
                        </AvatarFallback>
                      </Avatar>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-medium truncate">{c.partner.name}</span>
                          <span className="text-[10px] text-muted-foreground shrink-0">
                            {timeAgo(c.lastAt)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs text-muted-foreground truncate">
                            {c.lastMessage || 'No messages yet'}
                          </span>
                          {c.unread > 0 && (
                            <Badge className="shrink-0 h-4 px-1 text-[10px] bg-gold text-gold-foreground" aria-label={`${c.unread} unread messages`}>
                              {c.unread}
                            </Badge>
                          )}
                        </div>
                      </div>
                    </button>
                  )
                })
              )}
            </div>
          </ScrollArea>
        </aside>

        {/* Chat pane */}
        <section
          className={cn(
            'flex-1 flex-col min-w-0',
            activeId ? 'flex' : 'hidden sm:flex'
          )}
          aria-label="Conversation messages"
        >
          {!activeConv ? (
            <div className="flex-1 flex items-center justify-center p-8">
              <div className="text-center max-w-sm">
                <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted/50">
                  <MessageCircle className="h-6 w-6 text-muted-foreground/60" />
                </div>
                <p className="font-medium">Select a partner to start messaging</p>
                <p className="text-sm text-muted-foreground mt-1">
                  Only active partners can communicate.
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Chat header */}
              <div className="flex items-center gap-2 px-3 py-2.5 border-b border-border bg-background/80 backdrop-blur">
                <Button
                  variant="ghost"
                  size="icon"
                  className="sm:hidden h-9 w-9 shrink-0"
                  onClick={backToList}
                  aria-label="Back to conversations"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Avatar className="h-8 w-8 shrink-0">
                  {activeConv.partner.avatarUrl ? (
                    <AvatarImage src={activeConv.partner.avatarUrl} alt={`${activeConv.partner.name} avatar`} />
                  ) : null}
                  <AvatarFallback className="bg-muted text-xs">
                    {activeConv.partner.name.split(' ').map((n) => n[0]).join('')}
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold truncate">{activeConv.partner.name}</div>
                  <div className="text-[11px] text-muted-foreground truncate">
                    @{activeConv.partner.handle}
                    {reconnecting && (
                      <span className="ml-1.5 inline-flex items-center gap-1 text-amber-600 dark:text-amber-400" aria-live="polite">
                        · Reconnecting…
                      </span>
                    )}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 shrink-0"
                  onClick={() => featureToast('Voice call')}
                  aria-label="Start voice call"
                >
                  <Phone className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 shrink-0"
                  onClick={() => featureToast('Video call')}
                  aria-label="Start video call"
                >
                  <Video className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>

              {/* Messages — live region for screen readers */}
              <ScrollArea className="flex-1 min-h-0" aria-label="Message history">
                <div className="px-4 py-4 space-y-2">
                  {reconnecting && messages.length > 0 && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="mx-auto mb-2 inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-500/30 px-2.5 py-1 text-[11px] text-amber-700 dark:text-amber-300"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" aria-hidden="true" />
                      Reconnecting…
                    </div>
                  )}
                  {loadingMsgs && messages.length === 0 ? (
                    Array.from({ length: 4 }).map((_, i) => (
                      <div
                        key={i}
                        className={cn('flex', i % 2 === 0 ? 'justify-start' : 'justify-end')}
                        aria-hidden="true"
                      >
                        <Skeleton
                          className={cn('h-10 rounded-2xl', i % 2 === 0 ? 'w-48' : 'w-32')}
                        />
                      </div>
                    ))
                  ) : messages.length === 0 ? (
                    <div className="text-center py-10 text-sm text-muted-foreground">
                      No messages yet. Say hello.
                    </div>
                  ) : (
                    <ul role="log" aria-live="polite" aria-atomic="false" className="space-y-2 list-none p-0 m-0">
                      {messages.map((m) => <Bubble key={m.id} m={m} />)}
                    </ul>
                  )}
                  <div ref={messagesEndRef} aria-hidden="true" />
                </div>
              </ScrollArea>

              {/* Composer */}
              <div className="border-t border-border p-3 bg-background">
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 shrink-0 text-muted-foreground"
                    onClick={() => featureToast('Photo message')}
                    aria-label="Send photo"
                  >
                    <ImageIcon className="h-4 w-4" aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 shrink-0 text-muted-foreground"
                    onClick={() => featureToast('Video message')}
                    aria-label="Send video"
                  >
                    <Video className="h-4 w-4" aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 shrink-0 text-muted-foreground"
                    onClick={() => featureToast('Voice call')}
                    aria-label="Start voice call"
                  >
                    <Phone className="h-4 w-4" aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 shrink-0 text-muted-foreground"
                    onClick={() => featureToast('Video call')}
                    aria-label="Start video call"
                  >
                    <Video className="h-4 w-4" aria-hidden="true" />
                  </Button>
                  <Input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        send()
                      }
                    }}
                    placeholder="Write a message…"
                    aria-label="Write a message"
                    className="flex-1 h-9"
                  />
                  <Button
                    size="icon"
                    className="h-9 w-9 shrink-0"
                    onClick={send}
                    disabled={!draft.trim() || sending}
                    aria-label="Send message"
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </>
  )
}

function Bubble({ m }: { m: ChatMessage }) {
  const mine = m.mine
  const isCall = m.kind === 'voice' || m.kind === 'video_call'
  const kindLabel =
    m.kind === 'photo'
      ? 'Photo'
      : m.kind === 'video'
        ? 'Video'
        : m.kind === 'voice'
          ? 'Voice call'
          : m.kind === 'video_call'
            ? 'Video call'
            : null
  const senderLabel = mine ? 'You' : 'Partner'
  const timeLabel = new Date(m.createdAt).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })
  return (
    <li className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
      <div
        className={cn(
          'max-w-[80%] rounded-2xl px-3 py-2 text-sm',
          mine
            ? 'bg-primary text-primary-foreground rounded-br-md'
            : 'bg-card border border-border rounded-bl-md',
        )}
        role="article"
        aria-label={`${senderLabel} at ${timeLabel}${kindLabel ? `, ${kindLabel}` : ''}`}
      >
        {kindLabel && (
          <div
            className={cn(
              'flex items-center gap-1.5 mb-1 text-[11px] font-medium',
              mine ? 'text-primary-foreground/80' : 'text-muted-foreground',
            )}
          >
            {m.kind === 'photo' && <ImageIcon className="h-3 w-3" aria-hidden="true" />}
            {(m.kind === 'video' || m.kind === 'video_call') && <Video className="h-3 w-3" aria-hidden="true" />}
            {m.kind === 'voice' && <Phone className="h-3 w-3" aria-hidden="true" />}
            <span>{isCall ? `${kindLabel} started` : kindLabel}</span>
          </div>
        )}
        <div className="break-words whitespace-pre-wrap">{m.body}</div>
        <div
          className={cn(
            'mt-0.5 text-[10px]',
            mine ? 'text-primary-foreground/70' : 'text-muted-foreground',
          )}
        >
          {timeLabel}
        </div>
      </div>
    </li>
  )
}
