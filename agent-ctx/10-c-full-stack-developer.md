# Task 10-c — ChatView & SettingsView

## Context
Coterie PWA (Next.js 16 App Router, TS, Tailwind 4, shadcn/ui, emerald/gold premium theme, dark default).
Client-side view router via `useApp()` zustand store.

## What was built

### `src/components/views/chat-view.tsx` — partner messaging
- Two-pane on sm+ (w-72 list + flexible chat). Mobile: list XOR chat via local `activeId` state seeded from `useApp().selectedConversationId`.
- Conversation list: avatar/name/last-msg preview/timeAgo/gold unread badge; ScrollArea; skeletons + empty state.
- Chat header: partner avatar+name+handle, Phone + Video call icon buttons (toast "Feature available to active partners").
- Messages: ScrollArea flex-1 min-h-0; mine=right emerald primary bubble, theirs=left card bubble; timestamps; non-text kinds (photo/video/voice/video_call) rendered with icon+label; auto-scroll via ref + useEffect on length.
- Composer: Input + Send (Enter to send) + photo/video/voice/video_call icon buttons (toast only). Optimistic append -> POST /api/messages -> refetch -> bumpRefresh; rollback on error.
- Polls messages every 3s while a conversation is open (picks up the ~1.2s server-simulated reply).
- Top banner: "End-to-end private. Only active partners have access." Empty state copy per spec.
- Container height `h-[calc(100dvh-9.5rem)] md:h-[calc(100dvh-4rem)]` (mobile header 3.5rem + main pb-24 6rem vs desktop header 4rem).

### `src/components/views/settings-view.tsx` — admin + profile settings
- DesktopHeader + `max-w-3xl mx-auto px-4 md:px-6 lg:px-8 py-5 space-y-5`.
- Profile card (read-only): avatar, name, handle, bio, location, interests chips, twin balance+currency, wallet addr, verifications verified/total.
- Owner profile card (when `me.profile`): tagline, monthly/yearly price, max/active partners, min duration, response rate, rating stars; display-only Switches for hagglingEnabled & exclusivityOpen reflecting state.
- Platform Configuration card (admin): editable number inputs (maxProfilesSubscribed, maxPartnersPerProfile), grouped fee inputs (platformFee/upkeep/reserve/escrow) with live "Sum: N%" badge (emerald =100 / amber !=100), blockchain Select (Stellar/Ethereum/Polygon/BNB/Base/Solana), Save button (disabled when !dirty or saving) -> PATCH /api/config -> toast "Configuration saved" + bumpRefresh.
- Rating -> Payout mapping card: sorted 1-5 star rows with Stars + payout% badge + admin note.
- Footnote about independent subscriber/partner limits.
- Skeletons while loading; keyed off refreshKey.

## Lint
- `npx eslint` on both files: 0 errors.
- `bun run lint`: only 2 pre-existing errors in `app-shell.tsx` & `discovery-view.tsx` (NOT introduced here; left untouched).
- Dev server compiles cleanly.

## Conventions followed
- 'use client', useApp/api from @/lib/store, fmtMoney/timeAgo from @/lib/domain, cn, toast from sonner, DesktopHeader from app-shell, shadcn/ui components, lucide-react icons.
- Emerald/gold theme; no indigo/blue primary accents. No new routes, no test code.
- Typed via local interfaces (Me, MeProfile, ConfigForm, ChatMessage = Message & { mine: boolean }).

## Notes for downstream agents
- The Message type in `src/lib/types.ts` does NOT include `mine`; the /api/messages route DOES return it. ChatView augments locally as `ChatMessage`. If another view needs it, consider adding `mine?: boolean` to the shared Message type.
- ChatView is not yet wired into a router (page.tsx is still the default Z.ai placeholder) — a separate task owns the view switch.
