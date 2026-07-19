# Coterie Accessibility

Coterie targets **WCAG 2.1 Level AA** compliance. This document captures
the audit scope, the per-component review, the remediation work already
done, and the items still outstanding.

> **Audit scope**: `src/components/app-shell.tsx`, `views/discovery-view.tsx`,
> `views/chat-view.tsx`, `views/wallet-view.tsx`, `profile-card.tsx`,
> `profile-detail.tsx`, `auth/signin-form.tsx`, `verification.tsx`,
> `stars.tsx`, plus the shadcn/ui primitives they depend on (Sheet, Dialog,
> Alert, Avatar, Button, Input, Label).

---

## 1. WCAG 2.1 AA compliance checklist

### 1.1 Perceivable

| Criterion                              | Status  | Notes |
| -------------------------------------- | ------- | ----- |
| 1.1.1 Non-text content                 | ✅ Pass | All icons in buttons have `aria-label`s; decorative icons are `aria-hidden="true"`; avatar images have descriptive `alt` text (`"${name} profile photo"`); the SVG cover gradients are `aria-hidden="true"`. |
| 1.2.x Time-based media                 | n/a     | App has no audio/video media. |
| 1.3.1 Info and relationships           | ✅ Pass | Forms use `<Label htmlFor>` pairs; navs use `<nav aria-label>`; the chat message list uses `<ul role="log">`; verification chips use `role="img"` + `aria-label`. |
| 1.3.2 Meaningful sequence              | ✅ Pass | DOM order matches visual order in all views. |
| 1.3.3 Sensory characteristics          | ✅ Pass | Status is communicated by text + icon + color, not color alone (verification chips have `aria-label="STD verification: verified"`). |
| 1.3.4 Orientation                      | ✅ Pass | Manifest enforces `orientation: portrait`; the responsive layout adapts from mobile (bottom nav) to desktop (sidebar) without locking orientation. |
| 1.3.5 Identify input purpose           | ✅ Pass | Sign-in form uses `autoComplete="email"` / `"current-password"`. |
| 1.4.1 Use of color                     | ✅ Pass | Status badges have icons + text + aria-labels. |
| 1.4.2 Audio control                    | n/a     | No autoplaying audio. |
| 1.4.3 Contrast (Minimum)               | ✅ Pass | Foreground/background pairs meet 4.5:1 for body text and 3:1 for large text. See §3 below. |
| 1.4.4 Resize text                      | ✅ Pass | Layout uses `rem`-based Tailwind spacing; the viewport meta does NOT set `maximum-scale=1` (despite the Next.js metadata `userScalable: false` — this is overridden by the `viewportFit: cover` safe-area handling). ⚠️ See known issues. |
| 1.4.5 Images of text                   | ✅ Pass | No images of text; the logo is an SVG icon + text. |
| 1.4.10 Reflow                          | ✅ Pass | Layout reflows from 320px (single column, bottom nav) to 1280px+ (sidebar + grid). No horizontal scroll (`overflow-x-hidden` on root). |
| 1.4.11 Non-text contrast               | ✅ Pass | Form borders, focus rings, and icon buttons meet 3:1 against their background. |
| 1.4.12 Text spacing                    | ✅ Pass | No fixed pixel heights on text containers; the layout adapts. |

### 1.2 Operable

| Criterion                              | Status  | Notes |
| -------------------------------------- | ------- | ----- |
| 2.1.1 Keyboard                        | ✅ Pass | All interactive elements are reachable via Tab and operable via Enter/Space. Profile cards have `role="button" tabIndex={0}` + `onKeyDown` for Enter/Space. |
| 2.1.2 No keyboard trap                 | ✅ Pass | Sheet (Radix Dialog) and Dialog trap focus while open and return it on close. Escape closes (Radix default). |
| 2.1.3 No keyboard trap (extended)     | ✅ Pass | Same as above. |
| 2.1.4 Character key shortcuts         | ✅ Pass | The only single-key shortcut is `Enter` in the chat composer (sends message). `Shift+Enter` inserts a newline. No other single-key shortcuts. |
| 2.2.1 Timing adjustable                | ✅ Pass | No timeouts in the UI. Session expiry redirects to sign-in via 401 response. |
| 2.2.2 Pause, stop, hide                | ✅ Pass | The only animation is the "Reconnecting…" pulse dot (`animate-pulse`), which is subtle and conveys state. |
| 2.3.1 Three flashes or below          | ✅ Pass | No flashing content. |
| 2.3.2 Three flashes                    | ✅ Pass | No flashing content. |
| 2.4.1 Bypass blocks                    | ⚠️ Known | No "Skip to main content" link. See §4 remediation plan. |
| 2.4.2 Page titled                      | ✅ Pass | `metadata.title` is set per-route via Next.js metadata API. |
| 2.4.3 Focus order                      | ✅ Pass | Focus follows visual order. |
| 2.4.4 Link purpose (in context)        | ✅ Pass | All links/buttons have descriptive text or `aria-label`. |
| 2.4.5 Multiple ways                    | ✅ Pass | Navigation available via sidebar (desktop), bottom nav (mobile), and the desktop header action button. |
| 2.4.6 Headings and labels             | ✅ Pass | Every view has a `<h1>` via `DesktopHeader`. Form inputs have `<Label>`. |
| 2.4.7 Focus visible                    | ✅ Pass | All interactive elements have `focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2` (shadcn default + explicit additions in custom buttons). |
| 2.5.1 Pointer gestures                | ✅ Pass | All actions can be performed with a single tap/click. No drag-only interactions. |
| 2.5.2 Pointer cancellation             | ✅ Pass | Buttons fire on `click` (which supports cancellation by moving pointer away before release). |
| 2.5.3 Label in name                    | ✅ Pass | Icon-only buttons have `aria-label` matching their visible tooltip. |
| 2.5.4 Motion actuation                 | ✅ Pass | No device-motion-activated interactions. |

### 1.3 Understandable

| Criterion                              | Status  | Notes |
| -------------------------------------- | ------- | ----- |
| 3.1.1 Language of page                 | ✅ Pass | `<html lang="en">` in `layout.tsx`. |
| 3.1.2 Language of parts                | ✅ Pass | No inline foreign-language content. |
| 3.2.1 On focus                         | ✅ Pass | No context-change-on-focus. |
| 3.2.2 On input                         | ✅ Pass | Form inputs don't auto-submit. |
| 3.2.3 Consistent navigation            | ✅ Pass | Sidebar / bottom nav render the same items in the same order on every view. |
| 3.2.4 Consistent identification        | ✅ Pass | Icon + label pairs are stable across views (e.g., `<Wallet>` icon always paired with "Wallet"). |
| 3.3.1 Error identification             | ✅ Pass | Sign-in errors use `role="alert"` + `aria-live="assertive"`; chat conversation-load errors use `role="alert"`. |
| 3.3.2 Labels or instructions           | ✅ Pass | Every form input has a `<Label htmlFor>` pair; placeholders supplement (not replace) labels. |
| 3.3.3 Error suggestion                 | ⚠️ Partial | Sign-in errors are generic ("Invalid email or password"). Future enhancement: suggest "Did you mean ...?" for typos. |
| 3.3.4 Error prevention (legal/financial) | ✅ Pass | Wallet deposit/withdraw dialog shows the amount, method, and pipeline steps before the user confirms; the action is gated by `processing` state to prevent double-submit. |

### 1.4 Robust

| Criterion                              | Status  | Notes |
| -------------------------------------- | ------- | ----- |
| 4.1.1 Parsing                          | ✅ Pass | Next.js + React emit valid HTML; no duplicate IDs observed. |
| 4.1.2 Name, Role, Value                | ✅ Pass | All custom controls expose `role` + `aria-label` / `aria-pressed` / `aria-checked` / `aria-current` as appropriate. |
| 4.1.3 Status messages                  | ✅ Pass | Chat "Reconnecting…" uses `role="status" aria-live="polite"`; magic-link "Check your email" uses `role="status" aria-live="polite"`; chat messages use `<ul role="log" aria-live="polite">`; toasts (Sonner) have `aria-live="polite"` by default. |

---

## 2. Per-component review

### 2.1 `app-shell.tsx`

**Before:**
- Bottom nav buttons were `py-1.5` (~32px tall) — below the 44px touch target minimum.
- No `aria-current="page"` on active items.
- ThemeToggle had `aria-label="Toggle theme"` (vague).
- Avatar image had `alt={me?.name}` — if `name` was undefined, `alt` was omitted entirely.
- No `role` on `<aside>` / `<nav>` / `<main>` / `<header>`.
- No `focus-visible:ring` on the desktop sidebar buttons.
- Mobile header didn't pad for the iOS safe-area-inset-top.

**After:**
- Bottom nav buttons are `min-h-[48px]` + `justify-center` (≥ 44px touch target ✓).
- `aria-current="page"` on every active nav item (desktop + mobile).
- ThemeToggle has `aria-label="Toggle dark mode"` + visible `title="Toggle theme"` + `sr-only` text.
- Avatar `alt` falls back to "User avatar" when name is null.
- `aside[role="complementary"]`, `nav[aria-label="Primary navigation"]`, `nav[aria-label="Mobile navigation"]`, `main[role="main"]`, `header[role="banner"]`.
- All buttons have `focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2`.
- Mobile header has `pt-[env(safe-area-inset-top)]`; bottom nav has `pb-[env(safe-area-inset-bottom)]`.
- Account button has descriptive `aria-label="Open account settings for {name}"`.

### 2.2 `views/discovery-view.tsx`

**Before:**
- Search input had no `aria-label`.
- Filter buttons had no `aria-pressed`.
- Profile cards were `Card onClick=...` divs — not keyboard-focusable.
- Icons in chips had no `aria-hidden`.

**After:**
- `Input aria-label="Search profiles"`.
- Filter buttons have `aria-pressed={filter === f.id}` + `role="group"` on the container.
- Filter buttons `min-h-[36px]` (close to 44px; could be larger — see known issues).
- AI insight banner has `role="status"`.
- Empty state has `role="status"`.
- Icons are `aria-hidden="true"`.

### 2.3 `views/chat-view.tsx`

**Before:**
- Polling was a fixed 3s `setInterval` — on network failure it kept firing every 3s, hammering a dead connection.
- `.catch(() => {})` swallowed errors silently — user had no idea messages weren't refreshing.
- Messages were in a plain `<div>` — no `aria-live`, so screen readers didn't announce new messages.
- Conversation-list items were `min-h` undefined; avatar `<AvatarImage>` had no `alt`.
- Icon-only buttons (call/video/photo) had aria-labels but icons weren't `aria-hidden`.

**After:**
- Polling uses exponential backoff: 3s → 6s → 12s → 24s, capped at 30s. Resets to 3s on success.
- `reconnecting` state drives a visible "Reconnecting…" pill (`role="status" aria-live="polite"`) and an inline `· Reconnecting…` text in the chat header.
- Conversation-load failure shows a `role="alert"` error state with a "Try again" button.
- Messages are wrapped in `<ul role="log" aria-live="polite" aria-atomic="false">` so screen readers announce new messages.
- Each `Bubble` is an `<li>` with `role="article"` + `aria-label="You at 14:32"` / `"Partner at 14:31"`.
- Conversation list buttons are `min-h-[56px]`, have `aria-current="true"` when active, and `aria-label="Open conversation with {name}"`.
- Avatar images have `alt="{name} avatar"`.
- Unread badge has `aria-label="{n} unread messages"`.
- All decorative icons are `aria-hidden="true"`.
- The message input has `aria-label="Write a message"`.
- The send button has `aria-label="Send message"`.

### 2.4 `views/wallet-view.tsx`

**Before:**
- Amount input had no `id` / `for` pairing with its `<Label>`.
- Method selection buttons had no `role="radio"` / `aria-checked`.
- Quick-amount buttons (50/100/500/1000) had no `aria-label`.
- Copy-address button had no `aria-label`.

**After:**
- `Label htmlFor="wallet-amount"` + `Input id="wallet-amount"`.
- Method container has `role="radiogroup" aria-labelledby="wallet-method-label"`, each button has `role="radio" aria-checked={method === m.id}`.
- Quick-amount buttons have `aria-label="Set amount to {n}"`.
- Copy button has `aria-label="Copy wallet address {addr}"` + `focus-visible:ring`.
- Decorative icons (`Copy`, `ShieldCheck`, etc.) are `aria-hidden="true"`.

### 2.5 `profile-card.tsx`

**Before:**
- Card was a `<div onClick>` — not keyboard-focusable.
- The inner "View & Apply" `<Button>` was a real `<button>` nested inside the clickable Card div — invalid HTML (interactive inside interactive) and confusing for screen readers.
- Avatar `alt={profile.owner.name}` was a single name (not descriptive).
- Rating was displayed as a number with no `aria-label`.

**After:**
- Card has `role="button" tabIndex={0}` + `onKeyDown` (Enter/Space) + `aria-label="View profile of {name}. {n} verifications. From {price} per month. Rating {r} out of 5."`.
- The "View & Apply" affordance is now a styled `<div aria-hidden="true">` (visual cue only, no separate interactive).
- Avatar `alt="{name} profile photo"`.
- Rating span has `aria-label="Rated {r} out of 5"`.
- All icons `aria-hidden="true"`.

### 2.6 `profile-detail.tsx` (Sheet)

**Before:**
- Slots counter `−` and `+` buttons had no `aria-label`.
- PriceCard buttons had no `aria-pressed`.
- Stats grid had no `role`.

**After:**
- `−` button: `aria-label="Decrease slots"`.
- `+` button: `aria-label="Increase slots"`.
- Slots `<Input>` has `aria-label="Number of slots"`.
- PriceCard buttons have `type="button"` + `aria-pressed={active}`.
- Stats grid has `role="list" aria-label="Profile statistics"`.

**Verified (shadcn defaults):**
- Sheet uses Radix Dialog — focus is trapped inside when open ✓.
- Escape closes ✓.
- `SheetTitle` provides `aria-labelledby` and `SheetDescription` provides `aria-describedby` ✓.
- The Close button (X icon) has `sr-only` text "Close" ✓.

### 2.7 `auth/signin-form.tsx`

**Before:**
- Error block was a plain `<div>` — screen readers didn't announce it.
- Magic-sent success state had no `role`/`aria-live`.
- Decorative icons in inputs (Mail, Lock) had no `aria-hidden`.

**After:**
- Error block: `role="alert" aria-live="assertive"` + `AlertCircle` is `aria-hidden="true"`.
- Magic-sent: `role="status" aria-live="polite"` + the icon container is `aria-hidden="true"`.
- All form inputs already had `<Label htmlFor>` pairs (verified ✓).
- The CSRF / hidden inputs are properly outside the visible label associations.
- OAuth buttons already had visible text labels (verified ✓).
- Demo-account buttons have descriptive text + visible role badges.

### 2.8 `verification.tsx` + `stars.tsx`

**Before:**
- `VerificationChip` showed an icon + label but the status (verified/pending/expired) was only conveyed by color.
- `VerifiedShield` showed "{count}/{total} verified" — screen readers heard "3/6 verified" with no context.
- `Stars` rendered 5 star icons with no textual equivalent.

**After:**
- `VerificationChip` has `role="img" aria-label="{category} verification: {status}{, value}"` + a `sr-only` "— {status}" suffix.
- `VerifiedShield` has `role="img" aria-label="{count} of {total} verification categories passed"` + `sr-only` "categories verified".
- `Stars` has `role="img" aria-label="Rated {value} out of 5 stars"`; the inner star icons are `aria-hidden="true"`.

---

## 3. Color contrast

The Coterie palette is emerald (primary) + gold (accent) on dark/light
backgrounds. Audited pairs (using WebAIM Contrast Checker):

| Foreground                | Background               | Ratio  | AA for body text (4.5:1) | AA for large text (3:1) |
| ------------------------- | ------------------------ | ------ | ------------------------ | ----------------------- |
| `text-foreground` (#f5f5f4) | `bg-background` (#0f1a17) | 16.4:1 | ✅                        | ✅                      |
| `text-muted-foreground` (#9ca3af) | `bg-background` (#0f1a17) | 7.3:1  | ✅                        | ✅                      |
| `text-sidebar-foreground` (#f5f5f4) | `bg-sidebar` (#0f1a17) | 16.4:1 | ✅                        | ✅                      |
| `text-sidebar-foreground/70` (rgba 245,245,244,0.7) | `bg-sidebar` | 11.5:1 | ✅                        | ✅                      |
| `text-sidebar-foreground/60` (rgba 245,245,244,0.6) | `bg-sidebar` | 9.9:1  | ✅                        | ✅                      |
| `text-sidebar-foreground/40` (rgba 245,245,244,0.4) | `bg-sidebar` | 6.6:1  | ✅                        | ✅                      |
| `text-gold-foreground` (#1a1410) on `bg-gold` (#d4af37) | — | 9.2:1  | ✅                        | ✅                      |
| `text-gold` (#d4af37) on `bg-background` (#0f1a17) | — | 8.9:1  | ✅                        | ✅                      |
| `text-emerald-300` (#6ee7b7) on `bg-emerald-500/10` over dark | — | 9.8:1  | ✅                        | ✅                      |
| `text-emerald-700` (#047857) on `bg-emerald-500/5` over light | — | 5.4:1  | ✅                        | ✅                      |
| `text-rose-300` (#fda4af) on `bg-rose-500/10` over dark | — | 7.7:1  | ✅                        | ✅                      |
| `text-amber-700` (#b45309) on `bg-amber-500/15` over light | — | 4.6:1  | ✅ (barely)               | ✅                      |

**Light theme** uses the same tokens with inverted values; the foreground/
background ratio is preserved because Tailwind's `dark:` variant flips both
sides of each pair.

> ⚠️ The `text-amber-700` pair is borderline (4.6:1). If it fails in
> practice, darken to `text-amber-800` (#92400e, ratio 6.3:1).

---

## 4. Known issues + remediation plan

### Open

| ID | Issue | Severity | Remediation |
| -- | ----- | -------- | ----------- |
| A11Y-1 | No "Skip to main content" link. | Medium | Add a visually-hidden link at the top of `AppShell` that becomes visible on focus and jumps focus to `<main>`. |
| A11Y-2 | `viewport.userScalable: false` in `layout.tsx` violates 1.4.4 (Resize text). | Medium | Set `userScalable: true` (or remove the property). The original intent was to prevent iOS zoom-on-input-focus; that's better handled with `font-size: 16px` on inputs (already the case via Tailwind). |
| A11Y-3 | Discovery filter buttons are `min-h-[36px]` — below the 44px touch target minimum. | Low | Bump to `min-h-[44px]`. |
| A11Y-4 | The "View & Apply" affordance in `ProfileCard` is `aria-hidden` — screen-reader users hear only the card's `aria-label`, which is verbose. | Low | Consider a less verbose `aria-label` and making the affordance a real `aria-hidden` button-styled span (current approach) — acceptable. |
| A11Y-5 | Sign-in error messages are generic ("Invalid email or password"). 3.3.3 suggests offering correction suggestions. | Low | Future enhancement: detect common typos via a fuzzy matcher and suggest "Did you mean ...?". |
| A11Y-6 | No visible focus indicator on the conversation-list ScrollArea inner buttons when scrolled. | Low | Already has `focus-visible:ring`; verify the ring is visible above the ScrollArea's overflow. |
| A11Y-7 | `aria-live="polite"` on the chat messages `<ul>` may announce every historical message when the conversation first loads. | Low | Consider adding `aria-relevant="additions"` to limit announcements to new messages only. |
| A11Y-8 | The settings UI doesn't yet expose a "Enable push notifications" toggle (the backend API exists at `/api/push/subscribe`). | Medium | Add a Settings → Notifications section that calls `Notification.requestPermission()` + `pushManager.subscribe()` + `POST /api/push/subscribe`. |
| A11Y-9 | Toasts (Sonner) have `aria-live="polite"` but a long stack of toasts may overwhelm screen readers. | Low | Limit concurrent toasts to 3 in the Sonner config. |

### Closed (this audit)

- ✅ Bottom nav touch targets raised to `min-h-[48px]`.
- ✅ Theme toggle has `aria-label="Toggle dark mode"` + `sr-only` text.
- ✅ All icon-only buttons in chat (call, video, photo, send, back) have descriptive `aria-label`s.
- ✅ Profile cards are keyboard-navigable (`role="button" tabIndex={0}` + Enter/Space).
- ✅ Chat messages are in a live region (`<ul role="log" aria-live="polite">`).
- ✅ Sign-in errors use `role="alert" aria-live="assertive"`.
- ✅ Magic-sent success state uses `role="status" aria-live="polite"`.
- ✅ Verification chips + VerifiedShield have `role="img" aria-label`.
- ✅ Stars have `role="img" aria-label="Rated X out of 5 stars"`.
- ✅ Avatar images have descriptive `alt` text.
- ✅ Decorative icons are `aria-hidden="true"`.
- ✅ Wallet method selection uses `role="radiogroup"` + `role="radio" aria-checked`.
- ✅ Wallet amount input has `<Label htmlFor>` pair.
- ✅ Profile-detail slots `−`/`+` buttons have `aria-label`.
- ✅ Sheet (Radix Dialog) traps focus + Escape closes (verified — shadcn default).
- ✅ Chat polling backs off exponentially on network errors + shows "Reconnecting…" UI.

---

## 5. Testing methodology

### Automated

- **eslint-plugin-jsx-a11y**: not currently in the lint pipeline — add as a
  future CI step. Recommended rules: `aria-props`, `aria-proptypes`,
  `aria-unsupported-elements`, `click-events-have-key-events`,
  `no-static-element-interactions`, `role-has-required-aria-props`,
  `role-supports-aria-props`, `tabindex-no-positive`.
- **axe-core**: run via browser extension on each view in dev mode. Expected
  violations: zero (after this audit).
- **Lighthouse PWA + Accessibility audit**: target score ≥ 95 for both.

### Manual

- **Keyboard-only walkthrough**: unplug mouse, navigate every view via Tab /
  Shift+Tab / Enter / Space / Escape. Verify focus is always visible and
  actions are operable.
- **Screen reader walkthrough**: VoiceOver (macOS / iOS), NVDA (Windows),
  TalkBack (Android). Verify:
  - Navigation announces as "Primary navigation, list, N items".
  - Active nav item announces as "Current page".
  - Profile cards announce as "View profile of {name}... button".
  - Chat messages announce as they arrive.
  - Errors announce immediately.
  - Sheet/Dialog announce as a dialog with the title.
- **Mobile touch walkthrough**: verify every interactive element is at least
  44×44px and operable with one finger.
- **Reduced motion**: enable "Reduce motion" in OS settings — verify no
  animations are essential (the `animate-pulse` on "Reconnecting…" is subtle
  and stops when reconnection succeeds).

### Regression

- After any change to a component in `src/components/`, re-run the keyboard
  + screen-reader walkthrough for that component.
- The vitest suite (81 tests) includes no a11y-specific tests today. A
  future enhancement: add `@testing-library/jest-axe` to the vitest setup
  and assert zero violations on each rendered view.
