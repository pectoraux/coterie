# Know Your Customer (KYC) Policy

**Document owner:** Coterie Compliance Officer
**Effective date:** 2026-01-01
**Last reviewed:** 2026-07-19
**Version:** 1.0
**Jurisdiction:** Republic of Ghana

---

## 1. Purpose and Scope

This Know Your Customer (KYC) Policy defines how Coterie verifies the identity
of its customers and applies risk-based due diligence. It supports the broader
AML framework (see `AML_POLICY.md`) and underpins the trust model documented
in the L4 Identity & Trust Layer.

The policy applies to every natural person and legal entity that opens a
Coterie account, including:

- Individual subscribers and profile owners.
- Merchants and their beneficial owners.
- Developers using the public API.

## 2. Tiered Verification Framework

Coterie operates a three-tier KYC framework. A customer's tier determines the
transactions they may perform and the controls Coterie applies to them.

### Tier 1 — Basic

**Goal:** establish that the customer has control of a real email address and
phone number, sufficient for low-value exploratory use of the platform.

| Item | Requirement |
|------|-------------|
| Email verification | Six-digit OTP sent by email; valid for 15 minutes; max 5 attempts. |
| Phone verification | Six-digit OTP sent by SMS (Hubtel / Twilio / MTN); valid for 10 minutes; max 5 attempts. |
| Display name and handle | Required at signup. |
| Identity document | Not required. |
| Address | Not required. |

**Monthly volume cap:** 500 tGHS (deposits + withdrawals + transfers combined).

**Permitted actions:** discovery, applications, partnerships, deposits, withdrawals
≤ 500 tGHS / month, ratings, swaps, lotteries.

**Not permitted:** API access, merchant settlement, single transactions > 500 tGHS,
partnership subscription fees > 500 tGHS / month.

### Tier 2 — Standard

**Goal:** verify the customer's real-world identity against a government-issued
document, sufficient for mainstream platform usage and the public API.

| Item | Requirement |
|------|-------------|
| All Tier 1 requirements | Must be met and current. |
| Government-issued ID | Ghana Card (NIA PIN) **or** passport **or** driver licence. |
| ID verification method | Live provider check (NIA `ghana_card_api`, Jumio, Onfido) **or** manual admin review. |
| Selfie / liveness | Captured at the time of ID submission (manual review only). |
| Date of birth | Extracted from the ID document. |
| Nationality | Extracted from the ID document. |
| Name on ID | Must match the display name (within transliteration tolerance). |

**Monthly volume cap:** 10,000 tGHS (deposits + withdrawals + transfers combined).

**Permitted actions:** everything in Tier 1, plus:

- API developer access (after developer registration is approved).
- Merchant account creation (Tier 3 still required before first settlement).
- Partnership subscription fees up to 2,500 tGHS / month.
- Single transactions up to 2,000 tGHS without additional review.

### Tier 3 — Enhanced

**Goal:** apply Enhanced Due Diligence (EDD) to higher-risk customers
(high-volume individuals, all merchants before settlement, PEPs, customers
in high-risk jurisdictions).

| Item | Requirement |
|------|-------------|
| All Tier 2 requirements | Must be met and current. |
| Proof of address | Utility bill, bank statement, or government-issued letter ≤ 90 days old; address must match the user's stated location. |
| Source of funds | Customer-declared source of funds (employment, business, investment, gift, inheritance, other) with supporting evidence (e.g., recent payslip, bank statement showing inflows). |
| Source of wealth | For customers whose 30-day volume > 50,000 tGHS: customer-declared source of overall wealth. |
| Income verification | Recent payslip, business financials, or tax return (where applicable). |
| Senior compliance approval | The Compliance Officer (MLRO) or Deputy MLRO must explicitly approve Tier 3 elevation. |

**Monthly volume cap:** unlimited (subject to ongoing transaction monitoring
and the per-transaction thresholds in `AML_POLICY.md` §4.2).

**Permitted actions:** everything in Tier 2, plus:

- Merchants: first and subsequent settlements.
- Single transactions up to 10,000 tGHS without prior approval.
- Transactions > 10,000 tGHS with senior compliance approval.

## 3. Document Requirements Per Tier

| Document type | Tier 1 | Tier 2 | Tier 3 |
|---------------|:------:|:------:|:------:|
| Email | ✔ | ✔ | ✔ |
| Phone | ✔ | ✔ | ✔ |
| Ghana Card (NIA PIN, 10-digit personal ID, optionally GHA-prefixed) | — | ✔ (one ID required) | ✔ |
| Passport (MRZ, 6–12 alphanumerics) | — | ✔ (one ID required) | ✔ |
| Driver licence (Ghana or foreign, recognised format) | — | ✔ (one ID required) | ✔ |
| Selfie / liveness capture | — | ✔ (manual review path) | ✔ |
| Proof of address (≤ 90 days old) | — | — | ✔ |
| Source of funds declaration | — | — | ✔ |
| Income verification evidence | — | — | ✔ |
| Beneficial ownership declaration (merchants / legal entities) | — | — | ✔ (for each ≥ 25 % owner) |

### 3.1 Document quality

- Documents must be **colour scans or photos** at ≥ 1 MB and ≤ 10 MB.
- All four corners of the document must be visible; no glare, blur, or
  obstruction over the MRZ, photo, or signature.
- The document must be **valid on the date of submission** (expiry date in the
  future).
- Documents in a language other than English must be accompanied by a
  certified translation.
- Hard-copy originals are **not** accepted; only digital uploads via the
  `/api/identity/verify` endpoint or the in-app verification flow.

### 3.2 Document storage

- The raw document image is stored **encrypted at rest** in the media service.
- A SHA-256 content hash is recorded on the `IdentityDocument` row for
  tamper detection.
- The document number is **hashed** (sha256 of `documentType:number`) before
  persistence — Coterie never stores the raw document number in the
  application database. The provider's extracted data (e.g., holder name, DOB)
  is stored verbatim because it is required for ongoing screening.
- Verification evidence (provider raw response, selfie) is retained for
  90 days post-verification and then hard-deleted by the cleanup worker,
  unless a SAR is open on the customer (in which case retention is extended
  to 7 years).

## 4. Verification Process

### 4.1 Submission

A customer requests verification via the in-app UI (`/api/identity/verify`)
or, for developers, via the API (`POST /api/v1/identity/verify`). The request
includes:

- `documentType` (`ghana_card` | `passport` | `driver_license`).
- `documentData` (document number + holder details, depending on type).
- `images` (front, back, selfie) — required for the manual review path.
- Optional `providerName` override (defaults to the registry's per-type
  mapping).

### 4.2 Provider check

The identity service calls the configured provider:

| Provider name | Document types | Mode |
|---------------|----------------|------|
| `ghana_card_api` | ghana_card | Live (NIA PIN verification, `POST /api/v1/verify-pin`). |
| `passport` | passport, driver_license | Live (Jumio / Onfido — production configuration required). |
| `manual` | any | Always returns `verified=false`; queues for admin review. |

The provider returns `verified: true | false`, extracted data (where
applicable), and a `providerReference`. The service creates an
`IdentityVerification` row, an `IdentityDocument` row, and a
`VerificationAttempt` row.

### 4.3 Outcome

| Provider result | Verification status | Trust-score boost |
|-----------------|---------------------|-------------------|
| `verified: true` | `verified` | +30 (Ghana Card), +25 (passport), +20 (manual admin approve). |
| `verified: false` (provider) | `submitted` | 0 — queued for manual review. |
| `verified: false` (manual path) | `submitted` | 0 — queued for manual review. |
| Admin approve | `verified` | +20 (`MANUAL_REVIEW_TRUST_BOOST`). |
| Admin reject | `rejected` | 0 — customer may retry after 24 h. |

The verification is valid for **365 days** from `verifiedAt`; the
`expiresAt` field on `IdentityVerification` controls this. The
`verification-expiry-worker` marks expired verifications and the cleanup
worker hard-deletes the associated evidence.

### 4.4 Manual review queue

Administrators with the `admin.identity.manage` permission triage the
`submitted` queue via `GET /api/admin/identity?status=submitted` and decide
each item via `PATCH /api/admin/identity` (`approve` | `reject`). Approval
records the actor, the trust-score boost applied, and an optional reason.

## 5. Re-Verification Schedule

| Trigger | Action |
|---------|--------|
| Annual (every 365 days from `verifiedAt`) | Customer must re-submit the same document type or upgrade to a higher tier. The cleanup worker sets `status='expired'` 7 days after expiry; the UI surfaces a re-verify banner 30 days before. |
| Change of legal name | Customer must re-verify within 14 days. |
| Change of nationality / jurisdiction | Customer must re-verify within 14 days. |
| Sanctions / PEP match | Immediate re-screen; if confirmed, account is locked pending EDD. |
| Adverse media | Compliance review within 72 hours; may require re-verification. |
| Suspected account takeover | Account is locked; re-verification required before unlock. |
| Tier downgrade request | Re-verified at the lower tier; previous evidence hard-deleted. |

Customers who do not re-verify within the deadline have their tier
automatically downgraded to Tier 1 (volume cap re-applied) until they
complete re-verification.

## 6. PEP (Politically Exposed Person) Screening

A Politically Exposed Person is an individual who holds (or has held within
the past 12 months) a prominent public function, or a close associate or
family member of such a person. Coterie screens every customer against a
PEP database at the following points:

- **At Tier 2 verification** — screened against the consolidated PEP list
  before the verification is marked `verified`.
- **At Tier 3 elevation** — screened again, including family members and
  close associates declared by the customer.
- **Daily** — the full customer base is re-screened against the PEP list
  overnight; new matches raise an alert in the compliance queue.
- **On material change** — change of name, nationality, or jurisdiction
  triggers an immediate re-screen.

### 6.1 PEP categories screened

- Heads of state, heads of government, ministers, deputy ministers.
- Members of parliament, members of the judiciary, senior military officers.
- Ambassadors, senior executives of state-owned enterprises.
- Senior officials of political parties.
- Directors, deputy directors, and board members of international
  organisations (UN, AU, ECOWAS, World Bank, IMF, etc.).
- Family members (spouse, children, parents, siblings) and known close
  associates of any of the above.

### 6.2 PEP treatment

A confirmed PEP is automatically placed in the **High** customer risk tier
and is subject to:

- Enhanced Due Diligence (EDD) before any payment > 1,000 tGHS.
- Senior compliance approval for any new business relationship.
- Quarterly review of transaction activity.
- Source-of-wealth documentation on file.

PEPs are not refused service solely on the basis of being a PEP — they are
subject to enhanced controls.

## 7. Sanctions Screening

Coterie screens every customer and every counterparty against the following
lists, both at onboarding and ongoing:

- **UN Consolidated Sanctions List** — counter-terrorism, asset-freeze.
- **EU Consolidated Financial Sanctions List.**
- **OFAC SDN List** (US Treasury) — for USD-denominated exposure.
- **Bank of Ghana domestic sanctions list** (where published).
- **UK HM Treasury financial sanctions list.**

### 7.1 Screening points

| When | What is screened |
|------|------------------|
| Account registration | Customer name, email, phone, IP, device. |
| Tier 2 / Tier 3 verification | Customer name (including transliteration variants), DOB, nationality, document number (hashed). |
| Merchant creation | Business name, registration number, tax ID, beneficial owners. |
| Wire transfer in/out | Counterparty name + account reference. |
| Daily batch | Full customer base re-screened against delta updates of each list. |

### 7.2 Match handling

| Match type | Confidence | Action |
|------------|------------|--------|
| False positive | < 50 % | Cleared by compliance analyst; documented; customer notified only if account was temporarily restricted. |
| Possible match | 50 – 90 % | Account placed in `locked` status; EDD opened; decision within 24 h. |
| Confirmed match | > 90 % | Account **frozen** immediately; assets preserved; SAR filed with FIC within 24 h; counter-terrorist-financing report filed if UN list. |

A confirmed sanctions match is a **strict liability** event — Coterie does
not process any further transaction for the customer until the match is
formally cleared by the FIC in writing.

## 8. Risk Tier Lifecycle

```
   ┌────────────┐  Tier 1 verified   ┌────────────┐  Tier 2 verified    ┌────────────┐  Tier 3 verified    ┌─────────┐
   │ Onboarding ├───────────────────►│ Tier 1     ├────────────────────►│ Tier 2     ├───────────────────►│ Tier 3  │
   │ (no KYC)   │                    │ active     │                     │ active     │                    │ active  │
   └────────────┘                    └─────┬──────┘                     └─────┬──────┘                    └────┬────┘
                                           │                                  │                                │
                                           │ expired (no re-verify in 365 d) │                                │
                                           ▼                                  ▼                                ▼
                                     ┌────────────┐                  ┌────────────┐                    ┌────────────┐
                                     │ Tier 1     │                  │ Tier 1     │                    │ Tier 2     │
                                     │ expired    │                  │ downgrade  │                    │ downgrade  │
                                     └────────────┘                  └────────────┘                    └────────────┘
```

Risk-tier changes are audited via the `identity.*` audit-log actions and
reflected in the user's `trustScore` (recomputed on demand by the L4 identity
service).

## 9. Governance

- **Owner:** Compliance Officer (MLRO).
- **Review:** annually, and after any material change to the verification
  process, the provider set, or the regulatory environment.
- **Metrics:** the MLRO reports monthly to the Board on verification volumes,
  manual-review queue depth, average time-to-decision, and rejection rate.

---

**Contact:** `kyc@coterie.app` · `compliance@coterie.app`
