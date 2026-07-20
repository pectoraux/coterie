# Coterie — Security Documentation

This document is the canonical reference for the platform's security
posture. It covers: the security headers stamped on every response, the
Content-Security-Policy, CSRF protection, rate limiting, webhook
signature verification + replay detection, key rotation procedures,
account security, data encryption, secret management, the OWASP Top 10
compliance checklist, and the incident-response runbook.

> **Where to look for what**
> | Concern | File |
> |---|---|
> | Security headers + CSP + CSRF + rate limit | `src/middleware.ts` |
> | API auth, permissions, problem+json errors | `src/lib/api/middleware.ts`, `src/lib/api/errors.ts` |
> | Account lockout + fraud heuristics | `src/lib/security/fraud.ts` |
> | Device fingerprinting + session revocation | `src/lib/security/device.ts` |
> | Webhook signature verification | `src/lib/payment/providers/payswap/webhook-handler.ts` |
> | Webhook replay protection | `src/lib/security/webhook-replay.ts` |
> | Key rotation procedures | `src/lib/security/key-rotation.ts` |
> | Responsible disclosure | `public/.well-known/security.txt` |
> | CI security scanning | `.github/workflows/security-scan.yml` |

---

## 1. Security Headers Catalog

Every response (HTML pages, API JSON, static assets) carries these
headers. They are stamped in `src/middleware.ts → applySecurityHeaders`.

| Header | Value | Purpose |
|---|---|---|
| `X-Content-Type-Options` | `nosniff` | Blocks MIME-type sniffing — browsers must honour the declared `Content-Type`. |
| `X-Frame-Options` | `DENY` | Prevents the page from being framed (clickjacking). Superseded by `frame-ancestors 'none'` in the CSP, but kept for legacy browsers. |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Only send the origin (not the full URL + query) on cross-origin requests. |
| `Permissions-Policy` | `geolocation=(self), camera=(), microphone=()` | Disables the camera + microphone APIs entirely; restricts geolocation to same-origin callers. |
| `Content-Security-Policy` | (see §2) | Mitigates XSS, clickjacking, data exfiltration. |
| `X-Permitted-Cross-Domain-Policies` | `none` | Rejects Adobe Flash / PDF cross-domain policy files (`crossdomain.xml`). Belt-and-braces for legacy plugin runtimes. |
| `Cross-Origin-Opener-Policy` | `same-origin` | Isolates the browsing-context group — a cross-origin tab cannot reach into `window.opener` or `postMessage` this document. Blocks cross-origin `window.open` references + reverse-tabnabbing. |
| `Cross-Origin-Resource-Policy` | `same-origin` | Restricts who can embed this origin's sub-resources (`<img>`, `<script>`, `fetch()`, …) without explicit CORS. Blocks no-CORS cross-origin loads of images + scripts. |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains; preload` (prod only) | Forces HTTPS for 2 years; eligible for the HSTS preload list. |

Additionally, every API response carries `X-Request-Id`,
`X-Correlation-Id`, and `X-Trace-Id` headers (stamped in
`src/lib/api/middleware.ts → requestContext`) for distributed-tracing
correlation.

---

## 2. Content-Security-Policy

The CSP is defined in `src/middleware.ts` as a single string of
directives. Both dev and prod use the same flavour today (the difference
is reserved for future nonce-based hardening).

```
default-src 'self';
script-src 'self' 'unsafe-inline' 'unsafe-eval';
style-src 'self' 'unsafe-inline';
img-src 'self' data: https: blob:;
font-src 'self' data:;
connect-src 'self' https: ws: wss:;
media-src 'self' https: blob:;
object-src 'none';
base-uri 'self';
form-action 'self';
frame-ancestors 'none';
trusted-types 'allow-duplicates';
```

### Why `'unsafe-inline'` + `'unsafe-eval'` for scripts?

Next.js (App Router) emits inline scripts for hydration data + React
Server Component payloads. Without nonce support these would be blocked
by a strict CSP. Today we accept `'unsafe-inline'` as a calculated
trade-off — an injected `<script>alert(1)</script>` would still execute,
but the other directives still provide meaningful protection:

- `object-src 'none'` — no Flash/Java/PDF plugin content.
- `base-uri 'self'` — injected `<base>` tags can't redirect asset URLs.
- `form-action 'self'` — injected forms can't POST to attacker servers.
- `frame-ancestors 'none'` — no clickjacking.
- `connect-src 'self' https: ws: wss:` — limits where fetch/XHR/WebSocket
  can send data.

### Future enhancement — nonce-based CSP

Next.js supports generating a per-request nonce in middleware, passing it
to the React rendering tree, and stamping it on every inline script Next
emits. That allows dropping `'unsafe-inline'` from `script-src` entirely.
Rollout plan (tracked separately):

1. Generate a 128-bit nonce in `middleware.ts` (using the Edge Runtime's
   `crypto.getRandomValues`).
2. Set it as a request header (`X-Coterie-Nonce`) and a response header
   (`Content-Security-Policy` updated to `script-src 'self' 'nonce-<value>' 'unsafe-eval'`).
3. Read the nonce in `app/layout.tsx` and pass it to
   `next/script`'s `nonce` prop.
4. Audit every third-party script (Google Analytics, Sentry, Stripe.js)
   and either remove or nonce them.
5. Drop `'unsafe-inline'` from `script-src`.

`'unsafe-eval'` is harder to drop — it's required by some dev-mode
tooling (source maps) and may be required by certain client libraries.
Once nonce-based CSP lands, evaluate dropping `'unsafe-eval'` for prod
builds only.

### Trusted Types

The CSP includes `trusted-types 'allow-duplicates'` so the browser does
not refuse code that creates `TrustedType` policies. We do **not** enable
`require-trusted-types-for 'script'` (the strict enforcement) because
that would break React, Next.js dev tools, and many third-party libraries
that haven't been ported to the Trusted Types API.

Full Trusted Types enforcement is a separate initiative — the rollout
plan:

1. Audit every `innerHTML =` assignment and replace with
   `policy.createHTML(...)`.
2. Audit every `new Function(...)`, `eval(...)`, `setTimeout(string, ...)`
   call site.
3. Adopt the `trusted-types coterie-policy` directive (limit policies to
   a single named one).
4. Add `require-trusted-types-for 'script'` to the CSP.
5. Re-test every page (especially the rich-text editor + chart library).

### Subresource Integrity (SRI)

The app does not load external scripts on authenticated routes today.
The only external scripts are on `/docs` (Swagger UI) and `/redoc`
(Redoc), both of which load CDN scripts without SRI. This is acceptable
because those pages render no user data and are not authenticated.

If external scripts are introduced on authenticated routes (analytics,
error reporting, payment SDKs), SRI hashes become mandatory:

```html
<script
  src="https://cdn.example.com/lib.js"
  integrity="sha384-<base64-hash>"
  crossorigin="anonymous"
></script>
```

The hash is computed with `openssl dgst -sha384 -binary lib.js | openssl base64 -A`.

---

## 3. CSRF Protection

Implemented in `src/middleware.ts` (edge middleware, runs on every
matched request).

**Rule:** For non-GET/HEAD/OPTIONS requests to `/api/*` (except
`/api/auth/*` and `/api/webhooks/*`), the `Origin` header MUST match the
`Host` header. If they differ, the request is rejected with `403
application/problem+json` (`CSRF check failed: origin mismatch`).

**Why origin-checking instead of a CSRF token?**

- NextAuth's credentials callback uses a CSRF token (double-submit
  cookie pattern) — that's the only state-changing auth endpoint, and
  it's already protected.
- For all other API endpoints, the user is already authenticated via a
  `SameSite=Lax` cookie. `SameSite=Lax` blocks cross-site POSTs by
  default, so the only remaining CSRF vector is a same-site attacker
  (e.g. an XSS on a sibling path). The origin check closes that vector.
- Origin checking is simpler than token management (no token to mint,
  store, expire, refresh) and works for both cookie + bearer auth.

**Exemptions:**

- `/api/auth/*` — NextAuth handles its own CSRF tokens.
- `/api/webhooks/*` — server-to-server callers with no `Origin` header
  and no session cookie; they carry their own HMAC signature.

---

## 4. Rate Limiting

Two layers:

### Edge layer (`src/middleware.ts`)

- `POST /api/auth/callback/credentials` — 10 attempts / min / IP
  (edge-compatible in-memory sliding window).
- Returns `429 application/problem+json` with a `Retry-After` header.

### Application layer (`src/lib/api/middleware.ts → rateLimit`)

- Default API limiter: 100 req / min / (ip + userId).
- Auth limiter: 10 req / min / (ip + userId) (stricter, used for
  sign-in / sign-up).
- Returns `429 application/problem+json` with `code=RATE_LIMIT_EXCEEDED`
  and `retryAfter` (seconds).

The application-layer limiter uses an in-process `Map<string, number[]>`
— suitable for single-node deployments. For multi-node production, the
Redis-backed limiter in `src/lib/redis/rate-limiter.ts` should be wired
in (it shares state across instances via Redis).

---

## 5. Webhook Signature Verification + Replay Detection

### Signature verification

PaySwap signs the **raw request body** (the exact UTF-8 bytes received
over the wire — NOT a re-serialised JSON form) with HMAC-SHA256 using
the shared secret `PAYSWAP_WEBHOOK_SECRET`. The resulting hex digest is
sent in the `X-PaySwap-Signature` header.

Verification (`src/lib/payment/providers/payswap/webhook-handler.ts →
verifySignature`):

1. Compute `HMAC-SHA256(rawBody, secret)` as hex.
2. Compare with the header value using `timingSafeEqual` (constant-time
   comparison — prevents timing oracles).
3. If they differ or either is missing, return `401`.

### Replay detection

Two layered defenses (`src/lib/security/webhook-replay.ts`):

**a. Timestamp freshness** — the event envelope's `createdAt` is
parsed and compared to `now`:

| Age | Behaviour |
|---|---|
| < 5 min | Accept, `stale=false`. |
| 5 min – 1 hour | Accept, `stale=true` (surfaced in the admin UI for review). PaySwap's retry policy can legitimately produce events in this window. |
| > 1 hour | **Reject with 401** (`code=WEBHOOK_STALE_REJECTED`). Replay attack prevention. |
| Unparseable / missing | **Reject with 401**. |

**b. Nonce cache** — every accepted event id is stored in a cache
(Redis in prod, in-process Map in dev) with a 1-hour TTL. If the same
id arrives again after the cache entry has expired, it is rejected as a
replay (`code=WEBHOOK_REPLAY_DETECTED`, 401).

The cache uses the existing `Cache` abstraction
(`src/lib/redis/cache.ts`), which auto-degrades from Redis to in-process
Map. In a multi-node prod deployment, Redis is required so that an event
received on node A cannot be replayed against node B.

**Nonce release on handler failure** — if the downstream handler throws
(after the nonce was claimed), the route handler calls `releaseNonce()`
to remove the cache entry. This ensures PaySwap's retry isn't blocked by
the cache. Without this, a transient handler failure (e.g. DB connection
blip) would permanently block the event.

### Idempotency

In addition to the replay defenses, every webhook event is persisted to
the `WebhookEvent` table with a unique constraint on `externalId` (==
PaySwap's event id). A redelivered event hits the unique constraint and
is treated as a duplicate (returns 200). The downstream handlers
re-check the target intent's status before mutating, so even a
race-condition double-process is a no-op at the data layer.

---

## 6. Key Rotation Procedures

Reference implementation: `src/lib/security/key-rotation.ts`. The
actual env-var updates happen at the deployment layer (Vercel / Cloud
Run / docker-compose); this module documents the procedure, validates
new secrets, and writes an audit log entry.

### NEXTAUTH_SECRET

| Step | Action | Verification |
|---|---|---|
| 1 | Generate a new 256-bit secret: `openssl rand -base64 48`. | — |
| 2 | Set `NEXTAUTH_SECRET_V2` in the deployment environment. DO NOT remove `NEXTAUTH_SECRET`. | `curl $DEPLOY_URL/api/health` returns 200. |
| 3 | Redeploy. New JWTs are signed with V2; existing V1 tokens still verify (via `getAcceptedJwtSecrets()`). | Sign in fresh, GET `/api/me` returns 200. |
| 4 | Wait for the JWT maxAge (30 days default, 90 days for "remember me" sessions). | — |
| 5 | Remove `NEXTAUTH_SECRET`. Redeploy. | Sign in fresh, GET `/api/me` returns 200. |
| 6 | Mark the rotation complete in the audit log. | Query `audit_log` for `key_rotation.completed`. |

**Risk:** If you remove V1 before the longest-lived token expires, all
active sessions are invalidated. If the rotation is in response to a
suspected compromise, also call `/api/auth/signout-everywhere`
immediately after Step 3.

### PAYSWAP_API_KEY / PAYSWAP_API_SECRET / PAYSWAP_WEBHOOK_SECRET

PaySwap support MUST issue the new credentials externally. PaySwap will
keep the old pair valid for a grace period (default 7 days).

| Step | Action | Verification |
|---|---|---|
| 1 | Coordinate with PaySwap support: request new credentials. | — |
| 2 | Set `*_V2` env vars in the deployment environment. DO NOT remove V1. | `curl $DEPLOY_URL/api/health` returns 200. |
| 3 | Redeploy. Outbound PaySwap API calls authenticate with V2; inbound webhooks accept V1 OR V2 signatures (via `getAcceptedPaySwapWebhookSecrets()`). | Trigger a test webhook from the PaySwap dashboard — should return 200. |
| 4 | Register the new webhook secret with PaySwap. New events will be signed with V2. | — |
| 5 | Wait 7 days for PaySwap's grace period to elapse. | — |
| 6 | Remove the V1 env vars. Redeploy. | Trigger another test webhook — should still return 200. |

**Risk:** If PaySwap revokes V1 before Step 6, outbound calls (deposits,
withdrawals) will fail. If the rotation is in response to a suspected
compromise, also pause all wallet operations until Step 3 completes.

### Rotation status

The admin panel can call `getRotationStatus()` (from
`src/lib/security/key-rotation.ts`) to surface the current rotation
state for each secret:

- `idle` — V1 only, no rotation in progress.
- `in-progress` — V2 set, V1 still present (grace period).
- `cleanup-pending` — V2 only (rotation complete, but the audit log
  still references it).
- `unknown` — neither V1 nor V2 is set (config error).

---

## 7. Account Security

### Account lockout

`src/lib/security/fraud.ts → checkAccountLockout`:

- After **5 failed sign-in attempts within 15 minutes**, the user's
  `status` is flipped to `locked` and an in-app notification is fired.
- The failure counter is in-process (per server instance). For multi-node
  deployments, this should be moved to Redis (see `src/lib/redis/`).
- Successful sign-in clears the counter.

A locked account cannot sign in (the credentials provider throws
`This account is locked. Please contact support.`). An admin must
manually reactivate the account via `/api/admin/users` (`action:
reactivate`).

### Session revocation

`src/lib/security/device.ts`:

- `revokeDevice(deviceId, userId)` — marks a device as untrusted and
  revokes all sessions linked to it.
- `revokeAllSessions(userId, exceptSessionToken?)` — revokes every
  non-expired session for a user ("log out everywhere"), optionally
  preserving the current session.

Both update the `Session.revokedAt` column. The session-check logic in
`src/lib/auth/session.ts` checks `revokedAt` on every request and
returns 401 if the session has been revoked.

### Device management

`src/lib/security/device.ts → recordDevice`:

- On every sign-in, a `Device` row is upserted with a fingerprint
  derived from `sha256(userAgent | accept-language | /24-ip-prefix)`.
- The fingerprint is intentionally coarse (a /24 prefix for IPv4, /64
  for IPv6) so it stays stable across minor DHCP reassignments within
  the same network.
- Users can list their devices via `GET /api/auth/devices` and revoke
  any they don't recognise.

### Suspicious sign-in detection

`src/lib/security/fraud.ts → detectPaymentFraud` runs simple heuristics:

- Amount > 10× the user's historical deposit average.
- > 3 completed deposits in the last hour.
- Large first deposit with no prior deposit history.

Returns `{ risk: 'low' | 'medium' | 'high', reasons: string[] }`.
Wallet routes can use `risk === 'high'` to require admin approval
before crediting.

`src/lib/domain-engine/meeting-service.ts → detectFraud` runs the
full battery of meeting-verification checks (GPS proximity, BLE RSSI,
duration, signature, duplicate-day detection).

---

## 8. Data Encryption

### At rest

- **Database (Postgres in prod, SQLite in dev):** relies on the host's
  disk encryption (AWS RDS encryption at rest, GCP Cloud SQL encryption
  at rest, or LUKS for self-hosted Postgres). The application does NOT
  perform column-level encryption — fields like `email`, `bio`, and
  `twinBalance` are stored as plaintext in the DB. Sensitive fields
  (`passwordHash`, `token`, `refresh_token`) are hashed or are
  short-lived tokens.
- **Media uploads (S3 / GCS / Firebase):** the storage provider's
  server-side encryption is enabled by default (SSE-S3 or SSE-KMS).
- **Backups:** managed by the DB provider (RDS automated backups are
  encrypted by default).

### In transit

- **Client → Coterie:** HTTPS enforced via `Strict-Transport-Security`
  (2-year max-age + preload). HTTP requests are redirected to HTTPS at
  the load balancer / CDN.
- **Coterie → DB:** Postgres connections use SSL/TLS
  (`sslmode=require` in `DATABASE_URL`). Enforced by the DB provider's
  network policy.
- **Coterie → Redis:** Redis connections use TLS when `REDIS_URL`
  starts with `rediss://`. Plaintext for local dev (`redis://`).
- **Coterie → PaySwap:** HTTPS only. The PaySwap client
  (`src/lib/payment/providers/payswap/client.ts`) uses `fetch` with
  `https://` URLs and verifies the server certificate.
- **Coterie → email (SMTP):** STARTTLS is required when SMTP is
  configured (`secure: true` for port 465, opportunistic TLS for 587).

### Password storage

Passwords are hashed with `scrypt` (N=2^14, r=8, p=1) via
`src/lib/crypto.ts → hashPassword`. The hash includes the salt + cost
parameters, so it's forwards-compatible with stronger cost factors.

Verification uses `timingSafeEqual` to prevent timing oracles.

---

## 9. Secret Management

### Where secrets live

- **Dev:** `.env.development` (gitignored). Defaults are dev-safe so
  `./scripts/setup-dev.sh` works with zero configuration.
- **CI:** GitHub Actions secrets (per-environment).
- **Staging / Production:** the deployment platform's secret manager
  (Vercel Environment Variables, Cloud Run secrets, AWS Secrets Manager,
  GCP Secret Manager). Secrets are NEVER committed to the repo.

### Secret scanning

`.github/workflows/security-scan.yml` runs **Gitleaks** on every push /
PR + weekly. Gitleaks scans the full git history for common secret
patterns (AWS keys, GCP keys, Stripe keys, JWTs, private keys, …) and
uploads findings as SARIF to the GitHub Security tab.

### Rotation schedule

| Secret | Cadence | Trigger |
|---|---|---|
| `NEXTAUTH_SECRET` | Every 90 days OR on suspected compromise | See §6. |
| `PAYSWAP_API_KEY` / `PAYSWAP_API_SECRET` | Every 90 days OR on suspected compromise | See §6. |
| `PAYSWAP_WEBHOOK_SECRET` | Every 90 days OR on suspected compromise | See §6. |
| `DATABASE_URL` (password) | Every 90 days OR on DB personnel change | Managed by DB provider. |
| `REDIS_URL` (password) | Every 90 days | Managed by Redis provider. |
| `SMTP_PASSWORD` | Every 90 days OR on email provider change | Update in deployment env. |
| OAuth client secrets (Google, Apple, GitHub) | Every 180 days OR on personnel change | Provider dashboard. |

### Audit trail

Every key rotation writes an audit log entry
(`action='key_rotation.initiated'`,
`entityType='Secret'`, `entityId=<SECRET_NAME>`). The audit log is
immutable and stored in the `AuditLog` table. Admins can query it via
`GET /api/admin/audit`.

---

## 10. OWASP Top 10 (2021) Compliance Checklist

| # | Category | Status | Notes |
|---|---|---|---|
| A01 | Broken Access Control | ✅ | Every mutating endpoint uses `apiHandler(handler, { auth, permission })` which runs `authMiddleware` + `permissionMiddleware`. Permissions are RBAC + per-policy overrides (`src/lib/auth/permissions.ts`, `src/lib/policy/`). |
| A02 | Cryptographic Failures | ✅ | Passwords hashed with scrypt. JWTs signed with HS256 + a 256-bit secret. TLS enforced end-to-end. No plaintext secret storage. |
| A03 | Injection | ✅ | Prisma parameterised queries everywhere (no string-concatenated SQL). Input validation via `src/lib/api/validation.ts` (zod-style schemas). |
| A04 | Insecure Design | ✅ | Threat-modelled per feature. State machines for every aggregate. Idempotent + atomic wallet operations. Saga pattern for cross-aggregate flows. |
| A05 | Security Misconfiguration | ✅ | CSP + HSTS + X-Frame-Options + Permissions-Policy set on every response. Demo accounts disabled in prod (`DEMO_ENVIRONMENT=false`). Verbose errors only in dev. |
| A06 | Vulnerable & Outdated Components | ✅ | `npm audit --audit-level=high` runs on every PR + weekly (`.github/workflows/security-scan.yml`). Dependabot enabled. |
| A07 | Identification & Authentication Failures | ✅ | Account lockout after 5 failed attempts. Session revocation. Device fingerprinting. MFA available via magic-link + OAuth (Google, Apple, GitHub). |
| A08 | Software & Data Integrity Failures | ✅ | Lockfile pinned (`bun.lock`). CI builds from lockfile. Subresource Integrity planned for external scripts. Trusted Types allowed but not enforced (planned). |
| A09 | Security Logging & Monitoring Failures | ✅ | Every mutating API call writes an audit log entry. OTel tracing on every request. Prometheus metrics on every request. Security events table (`SecurityEvent`) for suspicious sign-ins. |
| A10 | Server-Side Request Forgery (SSRF) | ✅ | No outbound HTTP requests are made based on user input. PaySwap client URLs are constructed from a fixed base URL (`PAYSWAP_API_URL`). Image proxying is not implemented — users upload to S3/GCS directly via signed URLs. |

---

## 11. Incident Response

### Severity levels

| Level | Description | Examples | Response time |
|---|---|---|---|
| **SEV-1** | Active exploitation affecting user data or funds. | DB breach, PaySwap key compromise, mass account takeover. | < 1 hour. |
| **SEV-2** | Confirmed vulnerability with limited impact. | XSS on an authenticated page, IDOR allowing access to another user's wallet. | < 4 hours. |
| **SEV-3** | Potential vulnerability or defence-in-depth issue. | Missing rate limit on a new endpoint, CSP bypass. | < 24 hours. |
| **SEV-4** | Hardening / best-practice improvement. | Adding SRI to a CDN script, tightening a Permissions-Policy directive. | < 1 week. |

### Runbook

#### SEV-1 — Active exploitation

1. **Contain** — revoke the compromised secret:
   - DB breach → rotate `DATABASE_URL` (DB provider dashboard), revoke
     all active sessions (`/api/admin/users` → suspend, then reactivate
     after rotation).
   - PaySwap key compromise → `rotatePaySwapKeys(...)` immediately +
     pause all wallet operations (`/api/admin/wallets` → freeze).
   - Auth secret compromise → `rotateNextAuthSecret(...)` + force
     `/api/auth/signout-everywhere` for every user.
2. **Assess** — query the audit log for the suspected attack window
   (`GET /api/admin/audit?since=...&action=user.signin`).
3. **Notify** — contact `security@coterie.app` (the security team
   on-call). If user data was exfiltrated, prepare a breach-notification
   email (GDPR Article 33: 72-hour window).
4. **Eradicate** — patch the underlying vulnerability.
5. **Recover** — restore from backup if data was corrupted. Re-verify
   wallet balances via `reconcileWallet()` for every affected user.
6. **Post-mortem** — within 5 business days, write a blameless
   post-mortem covering: timeline, root cause, impact, what went well,
   what didn't, action items (with owners + due dates).

#### SEV-2 — Confirmed vulnerability

1. **Verify** — reproduce the vulnerability in staging.
2. **Patch** — ship a fix to staging, then production.
3. **Audit** — check the audit log for evidence of exploitation. If
   found, escalate to SEV-1.
4. **Disclose** — if reported by an external researcher, follow the
   responsible-disclosure policy (`public/.well-known/security.txt`).

#### SEV-3 / SEV-4 — Routine hardening

1. **File an issue** — describe the gap + proposed fix.
2. **Ship** — open a PR, run the security-scan workflow, merge after
   review.

### Contact

- **Security team:** `security@coterie.app` (security.txt)
- **On-call:** PagerDuty rotation (configured separately)
- **Hall of fame:** `https://coterie.app/hall-of-fame` (researchers who
  reported valid vulnerabilities)

---

## 12. References

- RFC 9116 (security.txt): https://www.rfc-editor.org/rfc/rfc9116.html
- RFC 7807 (problem+json): https://www.rfc-editor.org/rfc/rfc7807.html
- OWASP Top 10 (2021): https://owasp.org/Top10/
- Next.js CSP guide: https://nextjs.org/docs/app/guides/content-security-policy
- Trusted Types: https://developer.mozilla.org/en-US/docs/Web/API/Trusted_Types_API
- HMAC-SHA256: https://datatracker.ietf.org/doc/html/rfc2104
- HSTS Preload List: https://hstspreload.org/
