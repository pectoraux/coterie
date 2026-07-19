'use client'

import { create } from 'zustand'

export type ViewId =
  | 'discover'
  | 'partnerships'
  | 'wallet'
  | 'meetings'
  | 'verify'
  | 'ratings'
  | 'swaps'
  | 'lotteries'
  | 'chat'
  | 'settings'
  | 'security'
  | 'admin'

interface AppState {
  view: ViewId
  selectedProfileId: string | null
  selectedConversationId: string | null
  setView: (v: ViewId) => void
  openProfile: (id: string) => void
  openConversation: (id: string) => void
  refreshKey: number
  bumpRefresh: () => void
}

export const useApp = create<AppState>((set) => ({
  view: 'discover',
  selectedProfileId: null,
  selectedConversationId: null,
  setView: (v) => set({ view: v, selectedProfileId: null }),
  openProfile: (id) => set({ view: 'discover', selectedProfileId: id }),
  openConversation: (id) => set({ view: 'chat', selectedConversationId: id }),
  refreshKey: 0,
  bumpRefresh: () => set((s) => ({ refreshKey: s.refreshKey + 1 })),
}))

// Generic API fetcher with refresh trigger
export async function api<T = unknown>(
  path: string,
  options?: RequestInit
): Promise<T> {
  const res = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }))
    throw new Error(err.error || 'Request failed')
  }
  return res.json()
}
