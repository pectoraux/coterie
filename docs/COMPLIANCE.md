# Compliance

## Overview

Coterie prepares for GDPR, CCPA, and future compliance through abstraction layers. This document covers data retention, consent, right to delete, data export, and audit retention.

## GDPR Compliance Checklist

| Requirement | Status | Implementation |
|-------------|--------|----------------|
| Right to access (data export) | ✅ | `src/lib/compliance/gdpr.ts` → `exportData(userId)` |
| Right to erasure (right to delete) | ✅ | `src/lib/compliance/gdpr.ts` → `deleteData(userId)` |
| Right to rectification | ✅ | Users can edit profile via onboarding/settings |
| Right to data portability | ✅ | Export format is JSON |
| Right to object | ✅ | Notification preferences per category |
| Consent management | ✅ | `src/lib/compliance/consent.ts` |
| Data retention policy | ✅ | `src/lib/compliance/retention.ts` |
| Privacy by design | ✅ | Minimal data collection, private verification evidence |
| Breach notification | 📋 | Documented in DISASTER-RECOVERY.md |
| Data Protection Officer | 📋 | Assign when required |
| Records of processing | ✅ | AuditLog + PolicyAuditLog |

## CCPA Compliance Checklist

| Requirement | Status | Implementation |
|-------------|--------|----------------|
| Right to know (what data is collected) | ✅ | Privacy policy |
| Right to delete | ✅ | `deleteData(userId)` |
| Right to opt-out of sale | ✅ | Coterie does not sell data |
| Right to non-discrimination | ✅ | All features available to all users |
| Privacy policy | 📋 | Template below |

## Data Retention Policy

| Data Type | Retention Period | Action |
|-----------|-----------------|--------|
| Active sessions | 30 days (JWT expiry) | Auto-expire |
| Revoked sessions | 90 days | Delete by cleanup worker |
| Verification tokens | 24 hours | Auto-expire |
| Audit logs | 7 years | Legal requirement — never auto-delete |
| Verification evidence (medical) | 90 days post-verification | Delete (only status retained) |
| Messages | User-controlled | Delete on user request |
| Transaction records | 7 years | Legal requirement |
| Meeting proofs | 24 hours | Auto-expire |
| Analytics snapshots | 2 years | Aggregate, then delete |
| Webhook events | 30 days | Delete after processing |

## Consent Management

### Consent Record Model
```prisma
model ConsentRecord {
  id        String   @id @default(cuid())
  userId    String
  purpose   String   // marketing | analytics | essential
  granted   Boolean
  grantedAt DateTime?
  withdrawnAt DateTime?
  version   String   // consent version
  createdAt DateTime @default(now())
  @@index([userId, purpose])
}
```

### Consent Purposes
- **Essential** (always required): auth, payments, security
- **Analytics** (opt-in): usage tracking, recommendation learning
- **Marketing** (opt-in): newsletters, promotions

### API
- `POST /api/consent` — `{ purpose, granted }` — record consent
- `GET /api/consent` — list all consent records for the current user
- `DELETE /api/consent/:purpose` — withdraw consent

## Right to Delete

### Soft Delete (default)
- User row: `status = 'deleted'`, `email = anonymized`, `name = 'Deleted User'`
- Profile: `active = false`
- Messages: retained (other party's data)
- Transactions: retained (legal requirement)
- Audit logs: retained, actorId anonymized

### Hard Delete (on explicit request)
- Delete: profile, applications, partnerships, wallet (after withdrawal), messages, ratings, meetings, swaps, lottery tickets, notifications, verifications, devices, sessions
- Anonymize: audit logs (actorId → null), transaction records (userId → null, keep amount/date for legal)
- Delete: user row (after all FK references are removed/anonymized)

### Procedure
1. User requests deletion via: `DELETE /api/account` (with confirmation)
2. System verifies identity (password or MFA)
3. Soft delete executes immediately
4. Hard delete after 30-day grace period (user can cancel)
5. Data export offered before deletion

## Data Export

### API
- `GET /api/account/export` — returns a JSON file with all user data

### Export Format
```json
{
  "user": { "id", "email", "name", "handle", "bio", "location", "interests", "createdAt" },
  "profile": { "tagline", "description", "prices", "settings" },
  "wallet": { "balance", "currency", "transactions": [...] },
  "applications": [...],
  "partnerships": [...],
  "messages": [...],
  "ratings": [...],
  "meetings": [...],
  "verifications": [{ "category", "status", "issuedAt" }],
  "auditLogs": [{ "action", "createdAt", "ip" }],
  "consentRecords": [...]
}
```

Medical evidence (STD reports, etc.) is NEVER exported — only the verification status.

## Privacy Policy Template

```
Coterie Privacy Policy

1. Data We Collect
   - Account: email, name, handle, bio, location
   - Profile: tagline, description, pricing, preferences
   - Financial: wallet balance, transaction history (for legal compliance)
   - Verification: status only (medical reports are private)
   - Usage: login history, device fingerprints, audit logs
   - Communications: messages between partners

2. How We Use Data
   - Provide the partnership platform
   - Process payments via PaySwap
   - Verify identity and proximity
   - Prevent fraud
   - Comply with legal obligations

3. Data Sharing
   - PaySwap (payment processing) — only what's necessary for transactions
   - Verification providers (labs, photographers) — only verification requests
   - Law enforcement (when legally required) — via audit-logged requests
   - We never sell your data

4. Your Rights
   - Access: export your data
   - Delete: request erasure
   - Rectify: edit your profile
   - Object: manage notification preferences
   - Portability: JSON export

5. Data Retention
   - Active data: while your account is active
   - After deletion: 30-day grace period, then hard delete
   - Legal records: 7 years (transactions, audit logs)

6. Security
   - Encrypted in transit (TLS)
   - Passwords hashed (scrypt)
   - Audit trails for all actions
   - Regular security scans

Contact: privacy@coterie.app
```

## Audit Retention

Audit logs are retained for 7 years (legal requirement for financial platforms):
- `AuditLog` table — never auto-deleted
- `PolicyAuditLog` — never auto-deleted
- `WebhookEvent` — 30 days (sufficient for debugging)
- `MeetingAuditLog` — 1 year

## Data Processing Records

Every data access is logged:
- Who: actorId (user or system)
- What: action + entityType + entityId
- When: createdAt
- Where: IP + userAgent + requestId
- Why: reason (for sensitive operations)

These records serve as the "records of processing activities" required by GDPR Article 30.
