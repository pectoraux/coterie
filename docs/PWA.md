# Coterie PWA

Coterie is a Progressive Web App. Once installed it runs in its own
standalone window (no browser chrome), opens instantly from the home screen,
caches its app shell for offline use, and (when VAPID keys are configured)
receives push notifications even when the tab is closed.

This document covers: install, offline behaviour, push setup, the service
worker strategy, cache strategy, and known limitations.

---

## 1. Installation

### iOS / iPadOS (Safari)

1. Open Coterie in Safari (PWA install is Safari-only on iOS).
2. Tap the **Share** icon in the toolbar.
3. Tap **Add to Home Screen**.
4. Confirm the name (defaults to "Coterie") and tap **Add**.

The app appears on the home screen with the Coterie emerald-and-gold icon
and opens in standalone mode (no Safari address bar).

> Push notifications require **iOS 16.4+ / iPadOS 16.4+**. On earlier versions
> the app installs fine but the "Enable push" toggle is hidden.

### Android (Chrome / Edge / Firefox)

1. Open Coterie in the browser.
2. Tap the **three-dot menu** → **Add to Home screen** (or **Install app**).
3. Confirm. The app installs with its own icon and opens in a standalone
   window (custom Android taskbar entry, not a browser tab).

Alternatively, browsers may show an in-page **Install** prompt (the
`beforeinstallprompt` event). The Coterie UI will surface a "Install app"
button when this event fires (future enhancement).

### Desktop (Chrome / Edge / Brave)

1. Open Coterie.
2. Click the **install icon** in the address bar (⊕), or open the
   three-dot menu → **Cast, save, and share** → **Install page as app**.
3. Confirm. The app installs as a PWA window with its own dock/taskbar entry.

### Uninstall

- **iOS**: long-press the home-screen icon → **Remove App**.
- **Android**: long-press the icon → **Uninstall**.
- **Desktop**: chrome://apps → click the app → **Remove**.

---

## 2. Offline capabilities

The service worker (`/public/sw.js`) is registered on first load (production
only — skipped in `development` to keep HMR fast). It pre-caches the
**app shell** during install:

- `/` (entry HTML)
- `/manifest.json`
- `/offline.html`
- `/icon-192.png`, `/icon-512.png`, `/apple-touch-icon.png`,
  `/favicon-32.png`

When the network drops:

| Request type            | Behaviour                                                       |
| ----------------------- | --------------------------------------------------------------- |
| Navigation (HTML page)  | **Network-first** → falls back to cache → falls back to `/offline.html`. |
| App-shell assets (`/_next/static/*`, fonts) | **Cache-first** → falls back to network.        |
| API calls (`/api/*`)    | **Network-first** → falls back to cache (cached responses are returned with their original status code). |
| Images                  | **Stale-while-revalidate** (instant from cache, refresh in background). |
| POST / PUT / DELETE     | Always passed through to the network (never cached).            |

### Offline fallback page

When a navigation request fails AND the URL isn't in the cache, the SW
serves `/offline.html` — a self-contained branded page with a "Try again"
button, an auto-reload on `online` event, and a 15s polling retry.

### What still works offline

- Browsing the discovery feed (if cached).
- Viewing a profile you've already opened (Sheet content is cached via the
  navigation cache).
- Reading existing chat messages (cached from the last poll).
- Switching theme.

### What doesn't work offline

- Sending new chat messages (POST goes to network → fails).
- Wallet deposits / withdrawals (POST → fails).
- Discovering new profiles not yet cached.
- Receiving push notifications (the push service requires the device to be
  online — though once delivered, the OS shows them even if the app is
  closed).

---

## 3. Push notifications

### Architecture

```
┌──────────────┐  subscribe(POST)   ┌──────────────────┐
│   Browser    │ ─────────────────► │ /api/push/       │
│ (PushManager)│                    │   subscribe      │
└──────┬───────┘                    └────────┬─────────┘
       │                                     │ upsert
       │                                     ▼
       │                           ┌──────────────────┐
       │                           │ PushSubscription │
       │                           │     table        │
       │                           └────────┬─────────┘
       │                                    │
       │      send(userId, payload)        │
       │                                    ▼
       │  ◄──── encrypted POST ◄──── getPushProvider()
       │              (VAPID-signed)        │
       ▼                                    ▼
┌──────────────┐                   ┌──────────────────┐
│  FCM / APNs  │                   │  WebPushProvider │
│   Mozilla    │                   │  (server-side)  │
└──────────────┘                   └──────────────────┘
```

### VAPID key setup

Push notifications use the [Web Push API](https://developer.mozilla.org/en-US/docs/Web/API/Push_API)
with [VAPID](https://datatracker.ietf.org/doc/html/rfc8292) for application
identification. Generate a keypair ONCE per environment:

```bash
npx web-push generate-vapid-keys
```

Output:

```
✅ Generated VAPID keys successfully.

Public key:    BGev3bJ9...long base64url...
Private key:   abc1...short base64url...
```

Add them to `.env`:

```bash
VAPID_PUBLIC_KEY="BGev3bJ9...long base64url..."
VAPID_PRIVATE_KEY="abc1...short base64url..."
VAPID_SUBJECT="mailto:ops@coterie.app"
```

Restart the app. The settings UI's "Enable push" toggle now activates.

> **Stub mode** — when both `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` are
> blank (the default in dev), the `WebPushProvider` still persists
> subscriptions but doesn't actually POST to FCM/APNs. This makes the
> end-to-end subscribe/unsubscribe UI flow fully testable without setting up
> real VAPID keys.

### Production wiring (real sends)

The `WebPushProvider.sendOne` method currently throws a 503-shaped error in
configured mode because the `web-push` npm package isn't installed by
default. To enable real push delivery:

```bash
bun add web-push
```

Then in `src/lib/push/web-push.ts`, replace the `sendOne` body with:

```ts
import webpush from 'web-push'

webpush.setVapidDetails(this.subject, this.publicKey, VAPID_PRIVATE_KEY)

await webpush.sendNotification(
  JSON.parse(storedPayload),
  JSON.stringify(_payload),
  {
    vapidDetails: {
      subject: this.subject,
      publicKey: this.publicKey,
      privateKey: VAPID_PRIVATE_KEY,
    },
  },
)
```

The `send()` method already:
- Fans out to every active subscription via `Promise.allSettled`.
- Prunes subscriptions that return HTTP 404 or 410 (browser unsubscribed).
- Touches `lastUsedAt` on survivors.
- Counts `sent` / `pruned` / `failed` for observability.

### Subscribing from the browser

```ts
// 1. Fetch the VAPID public key from the server.
const res = await fetch('/api/push/subscribe')
if (!res.ok) return // 503 = stub mode
const { publicKey } = await res.json()

// 2. Convert the base64url key to a BufferSource for pushManager.subscribe.
const applicationServerKey = urlBase64ToUint8Array(publicKey)

// 3. Subscribe.
const sub = await navigator.serviceWorker.ready
  .then(reg => reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }))

// 4. Persist on the server.
await fetch('/api/push/subscribe', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(sub),
})
```

### Receiving a push

`/public/sw.js` listens for `push` events and calls
`self.registration.showNotification(...)` with the payload (title, body,
icon, badge, vibrate, data.url). Notification clicks focus an existing
window (or open a new one) and navigate to `data.url`.

### Unsubscribing

- **Browser-initiated**: `pushSubscription.unsubscribe()` then
  `DELETE /api/push/subscribe?endpoint=...`.
- **User-initiated** (e.g. sign out everywhere): `DELETE /api/push/subscribe`
  with no `endpoint` query → marks ALL of the user's subscriptions inactive.

### iOS / iPadOS push requirements

- **iOS / iPadOS 16.4+** only. Earlier versions don't support the Web Push
  API.
- The app MUST be **installed** (added to home screen) — push doesn't work
  in a Safari tab.
- The user MUST explicitly grant notification permission via
  `Notification.requestPermission()`.
- Notifications are delivered via APNs; expect ~5-30s latency.

---

## 4. Service worker strategy

| Strategy                  | When used                                       | Why                                                                 |
| ------------------------- | ----------------------------------------------- | ------------------------------------------------------------------- |
| **Cache-first**           | App shell (`/_next/static/*`, fonts, `/manifest.json`) | These are content-addressed — the URL changes when the file changes. Caching forever is safe. |
| **Network-first + fallback** | Navigations + API GETs                       | Always try to serve fresh content; fall back to cache when offline; fall back to `/offline.html` for navigations only. |
| **Stale-while-revalidate** | Images                                          | Serve from cache instantly (good perceived perf), refresh in background. |

### Versioning

The SW is versioned via `VERSION = 'coterie-v1'`. Each release bumps the
version. On `activate`, all caches NOT starting with the current version
prefix are deleted. On `updatefound`, the waiting SW is asked to
`skipWaiting` and the page reloads once so the user sees the new version
immediately (no "click to refresh" banner required).

### What the SW does NOT do

- It does NOT cache POST/PUT/DELETE (mutations always go to network).
- It does NOT cache `/api/auth/*` (auth state must be fresh).
- It does NOT cache cross-origin requests (analytics, OAuth providers).
- It does NOT cache Next.js HMR (`/_next/webpack-hmr`).

### Manual updates

To force every client to pick up a new SW:

1. Bump `VERSION` in `/public/sw.js`.
2. Deploy. Clients auto-update on next navigation (or immediately if the
   `updatefound` → `skipWaiting` → reload flow kicks in).

---

## 5. Cache strategy summary

| Cache name              | Contents                                              | TTL |
| ----------------------- | ----------------------------------------------------- | --- |
| `coterie-v1-shell`      | App-shell HTML, CSS, JS, fonts, manifest, icons.     | Until next deploy (versioned). |
| `coterie-v1-runtime`    | Navigations + API GET responses (network-first).     | Until next deploy. |
| `coterie-v1-images`     | All images (stale-while-revalidate).                 | Until next deploy (entries refresh in background). |

Old caches (`coterie-v0-*`, etc.) are deleted on `activate`.

---

## 6. Performance considerations

- The SW installs in <50ms (no network calls during install — `Promise.allSettled`
  ignores individual asset failures).
- The `register-sw.tsx` client component only registers in production. In
  development, the SW would interfere with HMR + turbopack, so it's skipped.
- The manifest declares `display: standalone` + `display_override:
  ['standalone', 'minimal-ui']` so that browsers without full standalone
  support fall back to `minimal-ui` (back/forward buttons visible).
- PNG icons are required by some platforms (notably older Android and iOS
  Safari before 17). The manifest includes both PNG (192, 512) and SVG
  (`any`) so every platform finds a usable icon.

---

## 7. Known limitations

| Limitation                                                              | Mitigation |
| ----------------------------------------------------------------------- | ---------- |
| iOS push requires iOS 16.4+ and home-screen install.                    | Hide the "Enable push" toggle when `Notification` is undefined or permission is denied. |
| Some Android OEMs (Xiaomi, Huawei) aggressively kill background SWs.   | Document the workaround for affected users; the next app open re-registers the SW automatically. |
| Push delivery latency on iOS is 5-30s (APNs batching).                  | Use the in-app bell feed for time-critical notifications; push is a "nice to have" layer. |
| Offline mode shows stale API responses, which may confuse users.       | The chat view shows a "Reconnecting…" banner when fetches fail; the offline page is shown for navigations only. |
| `web-push` npm package is not installed by default.                    | Documented above. `WebPushProvider.sendOne` throws a 503-style error in configured mode until the package is added. |
| The SW is skipped in development to avoid HMR conflicts.                | Test offline behaviour in `NODE_ENV=production` (or use Chrome DevTools → Application → Service Workers → "Update on reload" + "Bypass for network"). |
| The manifest's `shortcuts` use `?view=...` query params but the app's   | These shortcuts deep-link to `/` with a query param; a future enhancement can read `view` from `useSearchParams` and call `setView`. |
| router doesn't currently read them.                                     |          |

---

## 8. File reference

| File                                         | Purpose                                            |
| -------------------------------------------- | -------------------------------------------------- |
| `public/manifest.json`                       | PWA manifest (name, icons, shortcuts, theme).      |
| `public/sw.js`                               | Service worker (caching + push receiver).          |
| `public/offline.html`                        | Static offline fallback page.                      |
| `public/icon-192.png` / `icon-512.png`       | PNG icons (192 / 512 px) for manifest + Apple touch icon. |
| `public/apple-touch-icon.png`                | 180×180 PNG for iOS home screen.                   |
| `public/favicon-32.png`                      | 32×32 PNG for browser tab.                         |
| `src/components/pwa/register-sw.tsx`         | Client component that registers `/sw.js` in production. |
| `src/lib/push/types.ts`                      | `PushProvider` interface + payload types.          |
| `src/lib/push/web-push.ts`                   | `WebPushProvider` (RFC 8030 implementation, stub mode when no VAPID). |
| `src/lib/push/index.ts`                      | `getPushProvider()` factory + `registerPushProvider()`. |
| `src/app/api/push/subscribe/route.ts`        | POST/DELETE/GET endpoint for browser subscriptions. |
| `src/app/layout.tsx`                         | Mounts `<RegisterSW />` and declares viewport metadata. |
