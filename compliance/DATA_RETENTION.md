# Data Retention Schedule

**Document owner:** Coterie Data Protection Officer (DPO) + Compliance Officer (MLRO)
**Effective date:** 2026-01-01
**Last reviewed:** 2026-07-19
**Version:** 1.0

---

## 1. Purpose

This document is the **single source of truth** for how long Coterie retains
each category of personal and operational data, the action taken at the end
of the retention period, and the legal basis for both the retention and the
deletion.

It supports:

- The AML record-keeping obligation (7 years) — see `AML_POLICY.md` §6.
- The privacy-policy retention commitment — see `PRIVACY_POLICY.md` §4.
- The cleanup worker's automated deletion logic — `src/lib/workers/jobs/cleanup-worker.ts`.
- Regulatory audits by the Bank of Ghana and the Ghana Data Protection
  Commission.

## 2. Master Schedule

The table below lists each data type, its retention period, the action taken
at the end of the period, and the legal basis.

| # | Data type | Storage location (model) | Retention period | Action at end of period | Legal basis |
|---|-----------|--------------------------|------------------|-------------------------|-------------|
| 1 | Active account data (name, email, phone, handle, role, status) | `User` | While the account is active. | Soft-delete → 30-day grace period → hard delete. | Contract; legitimate interest. |
| 2 | Deleted account data | `User` (status=`deleted`) | 30-day grace period, then hard delete. | Hard delete by cleanup worker. | Contract (recovery window). |
| 3 | Financial records — wallet transactions, ledger entries, payment intents, deposit/withdrawal/transfer intents | `WalletTransaction`, `LedgerEntry`, `PaymentIntent`, `DepositIntent`, `WithdrawalIntent`, `TransferIntent` | **7 years** after the transaction date. | Hard delete. | Bank of Ghana AML/CFT/CPF Directive; L.I. 1987. |
| 4 | KYC document number (hashed) + extracted holder data | `IdentityDocument` | 7 years after end of relationship. | Hard delete. | AML Act, 2020 (Act 1044). |
| 5 | Verification evidence (document images, selfie, provider raw response) | `VerificationEvidence` (media service) | **90 days** after `verifiedAt`. | Hard delete by cleanup worker. | AML (evidence-only-short-term); data minimisation (GDPR Art. 5). |
| 6 | Identity verification records (status, tier, attempts) | `IdentityVerification`, `VerificationAttempt` | 7 years after end of relationship. | Hard delete. | AML Act, 2020. |
| 7 | Risk assessments | `RiskAssessment` | 7 years. | Hard delete. | AML record-keeping. |
| 8 | Audit logs (every business action) | `AuditLog` | **7 years** after creation. | Hard delete. | Bank of Ghana; AML Act. |
| 9 | Outbox / domain events | `OutboxEvent` | 90 days. | Hard delete. | Operational; legitimate interest. |
| 10 | Saga state | `Saga` | 30 days after terminal state. | Hard delete. | Operational. |
| 11 | Idempotency keys | `IdempotencyKey` | 7 days. | Hard delete. | Operational. |
| 12 | Webhook events (incoming + outgoing) | `WebhookEvent` | **30 days**. | Hard delete by cleanup worker. | Operational; troubleshooting. |
| 13 | Session data (login sessions, JWT refresh tokens) | `Session` | **30 days** of inactivity. | Hard delete by cleanup worker. | Security; legitimate interest. |
| 14 | Devices (fingerprint, last-seen) | `Device` | 12 months of inactivity. | Hard delete. | Security; legitimate interest. |
| 15 | Push notification subscriptions | `PushSubscription` | 12 months of inactivity or until unsubscribed. | Hard delete. | Consent. |
| 16 | Email verification tokens | `EmailVerificationToken` | 15 minutes (single-use). | Hard delete on use or expiry. | Security. |
| 17 | Password reset tokens | `PasswordResetToken` | 15 minutes (single-use). | Hard delete on use or expiry. | Security. |
| 18 | Phone verification OTPs | `PhoneVerification` | 10 minutes (single-use). | Hard delete on use or expiry. | Security. |
| 19 | MFA challenges | `MFAChallenge` | 5 minutes (single-use). | Hard delete on use or expiry. | Security. |
| 20 | MFA backup codes (hashed) | `MFABackupCode` | While MFA is enabled; hard delete on disable. | Hard delete on disable. | Security. |
| 21 | Login history | `AuditLog` (action=`user.signin`) | 2 years. | Hard delete. | Security; legitimate interest. |
| 22 | Verification evidence (in-person appointments — height, weight, appearance) | `VerificationAppointment`, `VerificationResult`, `VerificationBadge` | 7 years after the appointment. | Hard delete. | AML; KYC. |
| 23 | Partnership + application records | `Partnership`, `Application`, `MonthlyCycle`, `PaymentSchedule` | 7 years after termination. | Hard delete. | Contract; AML. |
| 24 | Conversations + messages | `Conversation`, `Message`, `TypingIndicator` | While account is active + 90 days after deletion. | Hard delete. | Contract; legitimate interest. |
| 25 | Reports of messages | `MessageReport` | 2 years after resolution. | Hard delete. | Trust & safety. |
| 26 | Ratings | `Rating` | 7 years. | Hard delete. | Contract; legitimate interest. |
| 27 | Meetings (proof, distance, duration) | `Meeting`, `MeetingAuditLog` | 7 years. | Hard delete. | AML; KYC. |
| 28 | Swaps + lotteries | `Swap`, `Lottery`, `LotteryTicket` | 3 years. | Hard delete. | Operational. |
| 29 | Notifications | `Notification` | 90 days after creation or read. | Hard delete by cleanup worker. | Operational. |
| 30 | Recommendation snapshots | `RecommendationSnapshot` | 7 days. | Hard delete (replaced by fresher snapshot). | Operational. |
| 31 | Feature flags | `FeatureFlag` | While product exists. | Hard delete on feature retirement. | Operational. |
| 32 | AppConfig / RatingConfig | `AppConfig`, `RatingConfig` | Singleton — never deleted. | n/a | Operational. |
| 33 | Policy / PolicyAuditLog | `Policy`, `PolicyOverride`, `PolicyAuditLog` | 7 years. | Hard delete. | Compliance; audit. |
| 34 | Merchant records | `Merchant`, `MerchantProfile`, `MerchantStaff`, `MerchantTransaction`, `MerchantSettlement` | 7 years after merchant closure. | Hard delete. | AML; contract. |
| 35 | Merchant API keys | `MerchantApiKey` | Until revoked + 90 days. | Hard delete after revocation grace period. | Security. |
| 36 | Subscription plans | `SubscriptionPlan` | While plan is offered. | Hard delete on plan retirement (after subscriber migration). | Operational. |
| 37 | User subscriptions | `UserSubscription` | 7 years after cancellation. | Hard delete. | AML; tax. |
| 38 | Platform fee config | `PlatformFee` | 7 years after superseded. | Hard delete. | Compliance; audit. |
| 39 | Revenue events | `RevenueEvent` | 7 years. | Hard delete. | Tax; Bank of Ghana. |
| 40 | Developer registrations | `Developer` | 7 years after rejection or suspension. | Hard delete. | AML; security. |
| 41 | Developer API keys | `ApiKey` | Until revoked + 90 days. | Hard delete after revocation grace period. | Security. |
| 42 | Webhook endpoints (developer-registered) | `WebhookEndpoint` | Until deactivated + 30 days. | Hard delete. | Operational. |
| 43 | API usage metrics | `UsageMetric` | 90 days. | Hard delete by cleanup worker (rolling). | Operational; legitimate interest. |
| 44 | Ghana payment methods (mobile money, bank accounts, saved cards) | `MobileMoneyAccount`, `BankAccount`, `SavedCard`, `UserPaymentProfile` | Until user deletes the method + 90 days. | Hard delete. | Contract; PCI-DSS (cards). |
| 45 | Backups | Encrypted DB dump | 30 days. | Overwritten / destroyed. | Disaster recovery. |
| 46 | Application logs (server stdout) | Log aggregator | 30 days. | Auto-rollover. | Operational. |
| 47 | SAR files + supporting investigation files | Secure SAR register (off-DB) | **7 years** after filing. | Hard delete. | AML Act, 2020 §X. |
| 48 | Compliance training records | HR system | 7 years after employee leaves. | Hard delete. | AML; HR. |

## 3. Active Accounts

For active accounts, all data types listed in §2 are retained while the
account is active. The retention period for each data type starts from the
event date (e.g., transaction date for financial records, `verifiedAt` for
verification evidence), **not** from the account's creation date.

## 4. Deleted Accounts

When a user requests account deletion:

1. **Soft-delete (immediate):** the `User.status` is set to `deleted`. The
   account is hidden from discovery, can no longer log in, and no further
   transactions are processed. The user may recover the account by logging
   in within the grace period.
2. **30-day grace period:** the user can recover the account by signing in
   with their credentials. Recovery restores the account to its previous
   state.
3. **Hard delete (after 30 days):** the cleanup worker permanently deletes
   the user row and all rows that depend on it (cascade), EXCEPT for rows
   subject to a longer retention period (financial records, KYC records,
   audit logs) which are anonymised (the `userId` is replaced with a
   one-way hash) rather than deleted, so the financial record-keeping
   obligation is met without retaining personally identifying data.

### 4.1 Legal hold override

If the account is under investigation, has an open SAR, or is subject to a
legal hold, the hard-delete step is **skipped** and the data is preserved
until the hold is released by the MLRO or DPO. The hold flag is stored on
the user record (`legalHoldUntil`).

## 5. Financial Records (7-Year Bank of Ghana Requirement)

Per the Bank of Ghana AML/CFT/CPF Directive and L.I. 1987, the following
records are retained for **7 years** from the date of the transaction:

- Wallet transactions (`WalletTransaction`).
- Ledger entries (`LedgerEntry`).
- Payment intents + sub-intents (`PaymentIntent`, `DepositIntent`,
  `WithdrawalIntent`, `TransferIntent`).
- Merchant transactions + settlements.
- User subscription invoices and revenue events.

After 7 years, the records are hard-deleted by the cleanup worker. Records
linked to a SAR are retained until the SAR is closed (which may extend
beyond 7 years).

## 6. Audit Logs (7 Years)

Every business action is recorded in `AuditLog`. Audit logs are retained for
**7 years** to support:

- AML investigations.
- Regulatory audits.
- Internal compliance reviews.
- Dispute resolution.

Audit logs are **immutable** (no `update` or `delete` operations are exposed
in the application layer) and tamper-evident (every row carries a content
hash). The cleanup worker hard-deletes audit-log rows older than 7 years in
batches of 1,000 to avoid locking the table.

## 7. Verification Evidence (90 Days Post-Verification)

Verification evidence (the raw document images, the provider's raw response,
the selfie capture) is retained for **90 days** after `verifiedAt`. This
window exists to:

- Allow the user to dispute a rejected verification.
- Allow the compliance team to inspect the evidence if the verification is
  later questioned.

After 90 days, the cleanup worker hard-deletes the evidence from the media
service. The hashed document number and extracted data (name, DOB,
nationality) are retained for 7 years per §6 of the AML policy.

If a SAR is open on the customer, the 90-day clock is paused and the
evidence is preserved until the SAR is closed.

## 8. Session Data (30 Days)

Login sessions (`Session` table) are retained for **30 days** of inactivity.
After 30 days without a refresh, the cleanup worker deletes the session row
and the user must re-authenticate. Active sessions (refreshed within 30
days) are retained indefinitely.

## 9. Webhook Events (30 Days)

Incoming and outgoing webhook events are retained for **30 days** for
troubleshooting and replay. After 30 days, the cleanup worker hard-deletes
the events.

## 10. Automated Cleanup

The cleanup worker (`src/lib/workers/jobs/cleanup-worker.ts`) runs hourly
and processes the retention schedule. For each data type, it:

1. Selects rows whose retention period has elapsed (batch of 1,000).
2. Optionally anonymises `userId` (for deleted accounts whose financial
   records are still within the 7-year window).
3. Hard-deletes the rows.
4. Logs a summary to `AuditLog` (action=`cleanup.run`).

The worker is idempotent — re-running it does not double-delete or fail on
missing rows.

## 11. Backups

Encrypted database backups are retained for **30 days**. Backups older than
30 days are overwritten by newer backups. Backups are subject to the same
retention obligations as the live database — a deletion request from a user
does not propagate to backups (which would be technically infeasible); the
user's data in backups is naturally purged as the backup rolls off after 30
days.

## 12. Legal Hold

A legal hold (set by the MLRO or DPO) overrides the retention schedule for
the affected data. While the hold is in place:

- The cleanup worker skips the affected rows.
- The data is not modified or deleted by any automated process.
- The hold is reviewed every 90 days; if no longer required, it is released
  and normal retention resumes.

## 13. Compliance and Audit

The DPO reviews this schedule annually and after any:

- Change in applicable law (Ghanaian, EU, or other).
- New product or data type introduced.
- Adverse finding by a regulator or auditor.

The cleanup worker's `cleanup.run` audit-log entries are reviewed monthly
to confirm the schedule is being applied correctly.

---

**Contact:** `privacy@coterie.app` · `compliance@coterie.app`
