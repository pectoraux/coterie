# Agent work record — Task A10-A11

**Agent:** main (Z.ai Code)
**Task:** Mobile/PWA Audit (A10) + Accessibility Audit (A11)
**Date:** 2026-07-19

## Context

This was a comprehensive audit task covering both PWA installability/offline/push
behavior and WCAG 2.1 AA accessibility compliance for the Coterie Next.js 16
partnership platform.

## Key artifacts produced

### PWA (Part 1)
- `public/manifest.json` — augmented with PNG icons, scope, display_override, lang, shortcuts.
- `public/sw.js` — new 9 KB dependency-free service worker with cache-first (app shell), network-first (nav + API), stale-while-revalidate (images), push receiver, notification click handler.
- `public/offline.html` — branded offline fallback page with auto-reload.
- `public/icon-{192,512}.png`, `public/apple-touch-icon.png`, `public/favicon-32.png` — generated from existing SVG via `sharp`.
- `src/components/pwa/register-sw.tsx` — client component that registers SW in production only.
- `src/lib/push/{types,web-push,index}.ts` — `PushProvider` interface + `WebPushProvider` (RFC 8030) with stub mode (no VAPID keys → persists subs but doesn't send).
- `src/app/api/push/subscribe/route.ts` — POST/DELETE/GET endpoints (returns 401 when unauth, 503 when stub mode).
- `prisma/schema.prisma` — added `PushSubscription` model (id, userId, endpoint unique, payload JSON, active, lastUsedAt).
- `docs/PWA.md` — 15 KB doc covering install, offline, push setup, SW strategy, cache strategy, known limitations (iOS 16.4+ requirement, etc.).
- `.env.example` — added `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` with `npx web-push generate-vapid-keys` recipe.

### Accessibility (Part 2)
- `docs/ACCESSIBILITY.md` — 22 KB WCAG 2.1 AA checklist + per-component review + color contrast audit (12 pairs) + remediation plan + testing methodology.

### Component fixes (a11y)
- `src/components/app-shell.tsx` — touch targets (≥44px), `role` on aside/nav/main/header, `aria-current="page"`, aria-labels on theme toggle + account button, focus-visible rings, safe-area top padding, `overflow-x-hidden` root.
- `src/components/profile-card.tsx` — `role="button" tabIndex={0}` + onKeyDown for Enter/Space (was div onClick), nested-button fix (inner Button → styled div aria-hidden), descriptive aria-label, alt text.
- `src/components/profile-detail.tsx` — aria-labels on slots −/+ buttons, `aria-pressed` on PriceCards, `role="list"` on stats grid.
- `src/components/views/discovery-view.tsx` — `aria-label` on search input, `aria-pressed` on filter buttons, `role="status"` on banners.
- `src/components/views/chat-view.tsx` — **major rework**: exponential backoff polling (3s→30s cap), `reconnecting` state with visible UI, error state with retry button, `<ul role="log" aria-live="polite">` for messages, `<li role="article" aria-label="You at 14:32">` per Bubble, aria-labels on every interactive element, alt text on avatars, `aria-hidden` on decorative icons.
- `src/components/views/wallet-view.tsx` — Label htmlFor pairing on amount input, `role="radiogroup"` + `role="radio" aria-checked` on method buttons, aria-labels on copy + quick-amount buttons.
- `src/components/auth/signin-form.tsx` — `role="alert" aria-live="assertive"` on error block, `role="status" aria-live="polite"` on magic-sent state.
- `src/components/verification.tsx` — `role="img" aria-label` on VerificationChip + VerifiedShield with sr-only status text.
- `src/components/stars.tsx` — `role="img" aria-label="Rated X out of 5 stars"`.

## Verification

```
$ bun run lint        → 0 errors, 0 warnings
$ npx vitest run      → 92/92 tests pass (was 81; count grew from prior stages)
$ curl /manifest.json → 200 application/json (with PNG icons, scope, shortcuts)
$ curl /sw.js         → 200 (serves correctly)
$ curl /offline.html  → 200 (serves correctly)
$ curl /icon-192.png  → 200 image/png
$ curl /icon-512.png  → 200 image/png
$ curl /api/push/subscribe → 401 (correctly requires auth)
```

## Key design decisions

1. **SW skipped in dev** — `register-sw.tsx` checks `process.env.NODE_ENV === 'production'` to avoid HMR/turbopack conflicts. Documented in `docs/PWA.md` how to test offline in Chrome DevTools.
2. **Stub-mode push** — `WebPushProvider.isConfigured` is false when VAPID env vars are missing. Subscriptions still persist (UI flow testable) but `send()` is a no-op. Avoids requiring `web-push` npm install for dev. Documented upgrade path in `docs/PWA.md` §3.
3. **ProfileCard as `role="button"`** — the original was a `<div onClick>` (not keyboard-focusable) wrapping a nested `<Button>`. Fixed by giving the Card div `role="button" tabIndex={0}` + `onKeyDown` and converting the inner Button to a styled `<div aria-hidden="true">` (avoids invalid interactive-inside-interactive HTML).
4. **Chat backoff** — replaced fixed 3s `setInterval` (which hammered dead connections) with recursive `setTimeout` + exponential backoff. Reset on success. Visible "Reconnecting…" state driven by `role="status" aria-live="polite"`.
5. **PushSubscription model** — added to Prisma schema with `@@unique([endpoint])` for idempotent re-subscribe. `payload` is JSON string (SQLite-safe). Ran `bun run db:push` successfully.

## Known follow-ups (documented in `docs/ACCESSIBILITY.md` §4)

- A11Y-1: Add "Skip to main content" link.
- A11Y-2: Set `viewport.userScalable: true` (currently false — violates 1.4.4).
- A11Y-3: Bump discovery filter buttons to `min-h-[44px]` (currently 36px).
- A11Y-8: Expose "Enable push" toggle in settings UI (backend API exists).
- Add `eslint-plugin-jsx-a11y` to CI pipeline.
- Add `@testing-library/jest-axe` to vitest setup for automated a11y regression tests.
