# Privacy Policy

**Document owner:** Coterie Data Protection Officer (DPO)
**Effective date:** 2026-01-01
**Last reviewed:** 2026-07-19
**Version:** 1.0
**Jurisdiction:** Republic of Ghana (Data Protection Act, 2012 — Act 843);
EU GDPR (where the data subject is in the EU).

---

## 1. Who We Are

Coterie ("we", "us", "our", "the Company") is a partnership platform operated
by Coterie Ltd., a company incorporated in the Republic of Ghana.

- **Data controller:** Coterie Ltd.
- **Data Protection Officer (DPO):** `privacy@coterie.app`
- **Compliance Officer / MLRO:** `compliance@coterie.app`
- **Postal address for privacy requests:** Coterie Ltd., Attn: DPO,
  Independence Avenue, Accra, Ghana.

This Privacy Policy explains what personal data we collect, why we collect it,
how we use it, who we share it with, how long we keep it, and the rights you
have over it.

## 2. Personal Data We Collect

We collect the following categories of personal data. Specific items depend
on the products you use and the KYC tier you have reached (see `KYC_POLICY.md`).

### 2.1 Account data

- Email address.
- Phone number (E.164 format).
- Display name and `@handle`.
- Hashed password (scrypt — never plaintext).
- Profile photo and cover image (if you upload one).
- Account status (active, suspended, locked, deleted).
- Account role (USER, VERIFIED_USER, MERCHANT, ADMIN, etc.).

### 2.2 Profile data

- Bio, tagline, description.
- Interests (categories you select).
- Location (city, latitude, longitude).
- Subscription pricing you set (monthly / yearly tUSD).
- Verification badges you hold.

### 2.3 Financial data

- Wallet balance and transaction history (deposits, withdrawals, transfers).
- Payment intents and their status.
- Mobile money accounts, bank accounts, and saved cards you register via the
  Ghana payment-methods feature.
- Merchant settlements and payout references.
- Subscription invoices and platform-fee breakdowns.

### 2.4 Verification data

- Identity document type (Ghana Card, passport, driver licence).
- Identity document **number** — hashed (SHA-256 of `documentType:number`) at
  the application layer; raw number is held transiently in memory only.
- Identity document images (front, back, selfie) — encrypted at rest.
- Extracted data from the verification provider (name, DOB, nationality,
  gender).
- Verification status and history (Tier 1 / 2 / 3, attempts, outcomes).
- Trust score and risk-tier assessments.

### 2.5 Usage data

- API requests you make (endpoint, method, status code, response time,
  API key prefix).
- Device fingerprint, IP address, user agent.
- Login history (timestamps, IP, device).
- Page-view events, feature usage (in-app analytics).
- Push notification subscriptions.

### 2.6 Communications data

- Conversations between users (messages, attachments, typing indicators).
- Support tickets and chat transcripts.
- Email and SMS messages we send you (transactional + marketing, where you
  have opted in).
- Records of phone calls with our support team (where applicable and where
  you have been informed).

### 2.7 Technical data (collected automatically)

- IP address (used for risk scoring and abuse prevention).
- Browser type, OS, device type.
- Cookies and local-storage entries (session ID, theme preference, CSRF
  tokens).

## 3. Legal Basis for Processing

We rely on the following legal bases (GDPR Article 6 and Ghana Data
Protection Act, Section 19):

| Processing activity | Legal basis | Specific ground |
|---------------------|-------------|-----------------|
| Account registration and authentication. | **Contract** | Necessary to perform the contract you are entering into by using Coterie. |
| Processing financial transactions. | **Contract** + **Legal obligation** | Bank of Ghana AML/CFT/CPF Directives; Anti-Money Laundering Act, 2020 (Act 1044). |
| Identity verification (KYC). | **Legal obligation** | Act 1044 §X; L.I. 1987. |
| Risk scoring and transaction monitoring. | **Legitimate interest** | Preventing fraud and money laundering on our platform. |
| Sanctions / PEP screening. | **Legal obligation** | UN Security Council resolutions; Act 1044. |
| Sending transactional emails and SMS. | **Contract** | Necessary to deliver the service you asked for. |
| Sending marketing communications. | **Consent** | You opt in at signup or in settings; you may withdraw consent at any time. |
| Internal analytics and product improvement. | **Consent** (in EU) / **Legitimate interest** (in Ghana) | We use aggregated / pseudonymised data only. |
| Sharing data with PaySwap. | **Contract** | Necessary to process your payments (PaySwap is our payment processor). |
| Sharing data with verification providers. | **Contract** + **Legal obligation** | Necessary to perform KYC checks required by law. |
| Sharing data with law enforcement. | **Legal obligation** | In response to lawful requests (subpoena, court order). |
| Record keeping (financial records 7 years). | **Legal obligation** | Bank of Ghana record-keeping directive. |

## 4. Data Retention

We keep your personal data only for as long as necessary for the purposes
set out in this policy and to comply with our legal obligations.

### 4.1 General retention

| Data category | Retention period | Trigger for deletion |
|---------------|------------------|----------------------|
| Active account data | While the account is active. | Account deletion request (subject to legal hold). |
| Deleted account data | 30-day grace period (recoverable), then hard delete. | Grace period elapses. |
| Financial records (transactions, ledger entries, invoices) | 7 years. | Bank of Ghana requirement. |
| Verification evidence (document images, provider raw response) | 90 days post-verification. | Cleanup worker hard-deletes. |
| KYC document number (hashed) and extracted data | 7 years after end of relationship. | AML requirement. |
| Audit logs | 7 years. | Bank of Ghana requirement. |
| Session data | 30 days of inactivity. | Auto-expiry. |
| Webhook events | 30 days. | Auto-expiry. |
| Login history | 2 years. | Rolling deletion. |
| Push-subscription payloads | Until you unsubscribe or 12 months inactive. | Auto-expiry. |
| Marketing consent log | Until consent withdrawn + 3 years. | Statute of limitations. |

See `DATA_RETENTION.md` for the comprehensive schedule.

### 4.2 Legal hold

If your account is subject to an ongoing investigation, SAR, or legal hold,
we retain all relevant data until the matter is fully resolved — even if the
normal retention period has elapsed. The legal-hold flag is set by the MLRO
or DPO.

## 5. Data Sharing

We do **not** sell your personal data. We share it only with the following
categories of recipients, for the purposes described:

### 5.1 Payment processor — PaySwap

- **Who:** PaySwap, our regulated payment service provider.
- **What:** name, email, phone, payment amount, currency, payment-method
  token, webhook event id.
- **Why:** to process deposits, withdrawals, and transfers on your behalf.
- **Legal basis:** contract (necessary to deliver the service).
- **Transfer mechanism:** PaySwap is a Ghanaian entity; no international
  transfer arises.

### 5.2 Identity verification providers

- **Who:** National Identification Authority (NIA, for Ghana Card),
  Jumio, Onfido, or other providers selected via the registry.
- **What:** document type, document number, document images, name, DOB.
- **Why:** to verify your identity as required by AML law.
- **Legal basis:** legal obligation + contract.
- **Transfer mechanism:** Standard Contractual Clauses (SCCs) where the
  provider is outside Ghana.

### 5.3 Communication providers

- **Who:** Twilio, Hubtel, MTN (SMS); our email SMTP provider.
- **What:** phone number, email, message body.
- **Why:** to deliver OTPs, transactional messages, and (with consent)
  marketing.

### 5.4 Cloud infrastructure

- **Who:** our cloud hosting provider and CDN.
- **What:** all data we store, in encrypted form.
- **Why:** to operate the service.

### 5.5 Law enforcement and regulators

- **Who:** Ghana Police Service, EOCO, Financial Intelligence Centre, Bank
  of Ghana, and other competent authorities.
- **What:** the specific data requested.
- **Why:** in response to lawful written requests (subpoena, court order,
  regulatory direction).
- **Legal basis:** legal obligation.

### 5.6 Professional advisors

- **Who:** external counsel, auditors, tax advisors.
- **What:** the minimum necessary for the engagement.
- **Why:** to obtain professional advice; they are bound by confidentiality.

### 5.7 Corporate transactions

In the event of a merger, acquisition, or sale of assets, we may transfer
your data to the acquiring entity. We will notify you in advance (where
legally required) and the acquirer is bound by this policy until you are
notified of any change.

## 6. Your Rights

You have the following rights over your personal data. To exercise any of
them, email `privacy@coterie.app` from the address registered on your
account.

| Right | What it means | Scope / limits |
|-------|---------------|----------------|
| **Access** | Receive a copy of the personal data we hold about you. | We respond within 30 days. We will verify your identity before disclosing. |
| **Rectification** | Correct inaccurate or incomplete data. | You can edit most profile fields in the app; for KYC-captured fields, contact support. |
| **Erasure** ("right to be forgotten") | Delete your account and the personal data we hold. | We honour the request subject to legal holds (e.g., 7-year financial record retention). Verification evidence is deleted within 90 days of verification regardless. |
| **Portability** | Receive your data in a structured, machine-readable format (JSON). | Applies to data you provided and that we process by consent or contract. |
| **Objection** | Object to processing based on legitimate interest or for direct marketing. | We will stop unless we have compelling legitimate grounds. |
| **Restriction** | Ask us to suspend processing while a dispute is resolved. | We may store the data but not otherwise process it. |
| **Withdraw consent** | Withdraw any consent you previously gave (e.g., marketing). | Withdrawal does not affect processing already carried out. |
| **Lodge a complaint** | Complain to the Ghana Data Protection Commission or your local supervisory authority. | You retain this right at all times; we ask that you contact us first so we can try to resolve the matter. |

## 7. International Transfers

Coterie is headquartered in Ghana. Some of our processors (cloud hosting,
identity-verification providers, communications providers) may transfer data
outside Ghana. Where this occurs, we ensure one of the following safeguards
is in place:

- **Adequacy decision** — the receiving country is recognised by the Ghana
  Data Protection Commission or the EU Commission as providing adequate
  protection.
- **Standard Contractual Clauses (SCCs)** — the processor signs the EU
  Commission's SCCs (or equivalent) with us.
- **Binding Corporate Rules** — for intra-group transfers.
- **Explicit consent** — in the rare case none of the above apply, we will
  ask for your explicit consent before the transfer.

A current list of countries to which personal data is transferred is
maintained by the DPO and available on request.

## 8. Security Measures

We take the security of your personal data seriously. We implement
organisational and technical measures appropriate to the risk:

### 8.1 Encryption

- **In transit:** all traffic over HTTPS (TLS 1.2+). Internal service-to-service
  traffic is also encrypted.
- **At rest:** database, file storage, and backups are encrypted (AES-256).
- **Document images:** encrypted at the application layer before storage.
- **Document numbers:** hashed (SHA-256) at the application layer — never
  stored in plaintext in our database.
- **Passwords:** hashed with scrypt + per-user salt.

### 8.2 Access controls

- **Role-based access control (RBAC)** — every employee's access is granted
  via the permission catalog (`src/lib/auth/permissions.ts`).
- **Least privilege** — employees have access only to the data necessary for
  their role.
- **Multi-factor authentication** — required for all employee access to
  production systems.
- **Just-in-time access** — production database access is requested per-task,
  time-boxed, and logged.
- **Offboarding** — access is revoked within 1 hour of an employee leaving.

### 8.3 Audit trails

- Every read or write of personal data is logged in the immutable `AuditLog`
  table with actor, IP, user-agent, and timestamp.
- Audit logs are retained for 7 years and are tamper-evident (content
  hashes on every row).
- The compliance team reviews audit logs for anomalies weekly.

### 8.4 Network and application security

- Web Application Firewall (WAF) at the edge.
- Rate limiting on every API endpoint (sliding-window per IP + per user/API
  key).
- Input validation at every API boundary (zod schemas).
- Output encoding to prevent XSS.
- Parameterised queries via Prisma ORM (no string-concatenated SQL).
- Regular dependency vulnerability scanning (`npm audit` / Snyk).
- Annual penetration test by an independent third party.

### 8.5 Incident response

See `INCIDENT_RESPONSE.md` for the full incident-response plan, including
72-hour breach notification to the regulator.

### 8.6 Business continuity

- Daily encrypted database backups (30-day retention).
- Multi-region deployment for the API gateway.
- Quarterly disaster-recovery drill.

## 9. Children's Privacy

Coterie is not directed at children under 18. We do not knowingly collect
personal data from anyone under 18. If you believe we have collected data
from a minor, please contact `privacy@coterie.app` and we will delete it.

## 10. Marketing Communications

We may send you marketing communications (product updates, partnership
opportunities) only if you have opted in. You can opt out at any time by:

- Clicking the unsubscribe link in any marketing email, OR
- Toggling the "marketing emails" preference in your settings, OR
- Emailing `privacy@coterie.app`.

Transactional messages (e.g., payment receipts, security alerts) are not
marketing and cannot be opted out of — they are necessary to deliver the
service.

## 11. Cookies and Similar Technologies

We use the following categories of cookies and local-storage entries:

| Category | Purpose | Examples | Retention |
|----------|---------|----------|-----------|
| Strictly necessary | Enable core functionality. | Session ID, CSRF token, theme. | Session / 30 days. |
| Functional | Remember your preferences. | Language, notification settings. | 12 months. |
| Analytics | Understand how the service is used (aggregated). | Page view, feature flag. | 12 months. |
| Marketing | Measure the effectiveness of campaigns. | UTM tags. | 30 days. |

You can manage cookie preferences via the cookie banner shown on first visit.
Strictly-necessary cookies cannot be disabled.

## 12. Changes to This Policy

We may update this policy from time to time. We will notify you of material
changes by:

- Email to the address on your account, at least 30 days before the change
  takes effect, AND
- An in-app banner for 14 days after the change.

The "Last reviewed" date at the top of this document is the effective date
of the current version.

## 13. Contact

For any privacy-related question, request, or complaint:

- **Email:** `privacy@coterie.app`
- **Postal:** Coterie Ltd., Attn: Data Protection Officer,
  Independence Avenue, Accra, Ghana.
- **Response time:** 30 days for access / portability requests;
  72 hours for breach-related complaints.

If you are not satisfied with our response, you have the right to complain
to the **Ghana Data Protection Commission** (https://dpc.gov.gh) or to your
local supervisory authority.

---

**Document control:**

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 1.0 | 2026-01-01 | DPO | Initial publication. |
| 1.0 | 2026-07-19 | DPO | Annual review — no material changes. |
