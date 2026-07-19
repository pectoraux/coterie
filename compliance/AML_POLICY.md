# Anti-Money Laundering (AML) Policy

**Document owner:** Coterie Compliance Officer
**Effective date:** 2026-01-01
**Last reviewed:** 2026-07-19
**Version:** 1.0
**Jurisdiction:** Republic of Ghana (Bank of Ghana / Financial Intelligence Centre)

---

## 1. Purpose and Scope

This Anti-Money Laundering (AML) Policy sets out the framework by which Coterie
("the Company", "we", "us") prevents its platform from being used to launder the
proceeds of crime, finance terrorism, or otherwise facilitate financial crime.

The policy applies to:

- All Coterie employees, contractors, and interns.
- All Coterie products that touch customer funds, including the wallet, deposits,
  withdrawals, transfers, partnership subscriptions, merchant settlements, and the
  public developer API.
- All customers (users, profile owners, merchants, and developers) regardless of
  their jurisdiction of residence.

## 2. Risk-Based Approach (RBA)

Coterie does not apply a uniform level of scrutiny to every customer. We assess
the money-laundering and terrorist-financing (ML/TF) risk each customer presents
and apply controls commensurate with that risk.

### 2.1 Customer risk tiers

| Tier | Definition | Examples | Default controls |
|------|------------|----------|------------------|
| **Low** | Verified individuals with predictable, low-value usage. | Verified user with Tier 1 KYC, monthly volume < 500 tGHS. | Standard KYC, transaction monitoring, annual re-verification. |
| **Medium** | Verified individuals with higher volumes, or merchants. | Tier 2 KYC user, active subscription, merchant with monthly settlements. | Enhanced transaction monitoring, quarterly review, PEP/sanctions re-screen at each material change. |
| **High** | PEPs, customers in high-risk jurisdictions, structuring behaviour, adverse-media matches. | PEP or close associate; customer in FATF grey/black-listed jurisdiction; structuring detected. | Enhanced Due Diligence (EDD), senior compliance approval required before any payment > 1,000 tGHS, monthly review. |

A customer's risk tier is stored on the user record and is recalculated whenever:

- KYC tier changes.
- Sanctions / PEP screening returns a new match.
- A `RiskAssessment` is computed by the L5 risk engine with a score ≥ 50
  ("high" level).
- The customer crosses a volume threshold (10,000 tGHS cumulative in 30 days).
- An adverse-media alert is raised.

### 2.2 Product / transaction risk

| Product | Inherent risk | Mitigation |
|---------|---------------|------------|
| Wallet deposit (twin tokens) | Low — funds arrive via PaySwap (regulated PSP). | Per-intent monitoring, velocity checks. |
| Wallet withdrawal | High — funds leave the platform. | Two-factor confirmation, withdrawal fee, risk-engine hook (`assessBeforePayment`), payout review queue for amounts > 1,000 tGHS. |
| Transfer (peer-to-peer) | Medium — circular flows can launder. | Velocity cap (10 transfers / hour), relationship graph anomaly detection, structuring detector. |
| Partnership subscription | Low — predictable monthly fee. | Plan-level fee config, RevenueEvent logging. |
| Merchant settlement | High — bulk payout to a third party. | Merchant KYC, settlement period (T+2), gross/net reconciliation, manual approval for first 3 settlements. |
| API access | Medium — programmatic access at scale. | API key scopes, per-key rate limit, UsageMetric audit per request. |

## 3. KYC Requirements

Coterie operates a tiered KYC programme (see `KYC_POLICY.md` for the full
schedule). The AML-relevant controls are:

- **Identity verification before payments above threshold.** No customer may
  send a payment, withdrawal, or transfer whose single amount exceeds
  **500 tGHS** until they have completed at least Tier 2 KYC (Ghana Card or
  passport verification). The threshold is enforced inside `wallet-service.ts`
  via a pre-payment check that consults the identity service.
- **Tier 3 KYC** (proof of address + income verification) is required for any
  customer whose 30-day cumulative transaction volume exceeds **10,000 tGHS**,
  and for all merchants before their first settlement.
- **Beneficial ownership.** For merchants (corporations, partnerships, LLCs),
  Coterie identifies every individual who owns or controls ≥ 25 % of the
  entity, and applies Tier 2 KYC to each beneficial owner.

## 4. Transaction Monitoring

Coterie monitors every financial transaction in real time via the L5 Risk Engine
and a set of post-event detectors. Each detector raises an alert that is
triaged by the compliance team.

### 4.1 Velocity rules

| Metric | Threshold (per customer / per API key) | Action |
|--------|----------------------------------------|--------|
| Withdrawals per hour | > 3 | Alert — review queue. |
| Withdrawals per 24 h | > 6 | Auto-block for 1 h + alert. |
| Transfers per hour | > 10 | Alert — review queue. |
| Failed payments per 24 h | ≥ 3 | Risk score boost (+30). |
| API requests per minute (per key) | > 60 (default) or per-key override | HTTP 429 — rate limited. |
| API requests per minute (per IP) | > 600 | HTTP 429 — rate limited. |

### 4.2 Amount thresholds

| Threshold (single transaction, tGHS) | Tier required | Action |
|--------------------------------------|---------------|--------|
| ≤ 500 | Tier 1 | Allowed. |
| 500 – 2,000 | Tier 2 | Allowed; logged to `RevenueEvent`. |
| 2,000 – 10,000 | Tier 2 + risk score < 50 | Allowed; logged + reviewed daily. |
| > 10,000 | Tier 3 + senior compliance approval | Held in escrow until approved. |
| > 50,000 (cumulative / 30 days) | Tier 3 + EDD file | SAR if no legitimate source of funds. |

### 4.3 Structuring detection

Coterie flags any customer whose pattern of transactions appears designed to
evade a threshold. Specifically, the detector raises an alert when:

- ≥ 3 transactions in 24 h, each just below an amount threshold (within 10 %),
  by the same customer or related customers (same device, same IP, or in a
  transfer cluster); OR
- A withdrawal is split into multiple smaller withdrawals within 1 hour.

A structuring alert automatically raises the customer's risk tier to **High**
and triggers EDD.

### 4.4 Suspicious patterns

The compliance team also reviews:

- Round-number transactions repeated at regular intervals (possible layering).
- In-out patterns (funds deposited and withdrawn within 60 minutes).
- Transfers between apparently unrelated customers that form a cycle of length
  ≤ 5 (graph cycle detection runs nightly).

## 5. Suspicious Activity Reports (SAR)

### 5.1 Internal reporting

Any employee or system alert that suspects money laundering must escalate to
the Compliance Officer (MLRO) via:

1. The internal `compliance-alert` queue (created by the risk engine), AND
2. Email to `mlro@coterie.app` within **1 hour** of detection.

The MLRO reviews the alert within **24 hours** and decides whether to:

- **Close** the alert (with documented reason), OR
- **Escalate** to a Suspicious Activity Investigation (SAI), OR
- **File a SAR** with the Financial Intelligence Centre (FIC).

### 5.2 Filing a SAR with the FIC

SARs are filed electronically via the FIC's secure GOAML portal
(https://fic.gov.gh). The filing must include:

- The customer's identity (KYC tier, document numbers, contact details).
- The suspicious transactions (dates, amounts, counterparties, intent IDs).
- The grounds for suspicion.
- Any internal investigation findings.

The MLRO files the SAR **within 24 hours** of the decision to escalate. A copy
of the filed SAR (with the FIC reference number) is retained for **7 years**
in the secure SAR register.

### 5.3 Tipping-off prohibition

Once a SAR has been filed or an investigation is underway, no Coterie employee
may disclose that fact to the customer or any third party. Tipping-off is a
criminal offence under the Anti-Money Laundering Act, 2020 (Act 1044) of
Ghana. Any employee who suspects tipping-off has occurred must report it to
the MLRO immediately.

### 5.4 Account freezing

Where the MLRO has reasonable grounds to suspect that an account is involved
in money laundering, the MLRO may instruct the engineering team to:

- Suspend withdrawals and transfers (the `user.status = 'locked'` flag).
- Preserve all related records and audit logs.
- Notify the FIC within 24 hours.

The account remains frozen until the FIC issues a written consent to release
or until 7 working days have elapsed (whichever is earlier), per Act 1044.

## 6. Record Keeping

Coterie retains the following records for a minimum of **7 years** after the
end of the customer relationship or the date of the transaction (whichever is
later), as required by the Anti-Money Laundering Regulations, 2011 (L.I. 1987)
and Bank of Ghana AML/CFT/CPF Directives:

- Customer identification records (KYC documents, verification evidence).
- Transaction records (deposits, withdrawals, transfers, settlements).
- Account opening forms and electronic audit trail.
- SARs and supporting investigation files.
- Compliance training records.
- Internal compliance reports and risk assessments.

Records may be retained in electronic form provided they are:

- Reproducible on demand within 24 hours.
- Time-stamped and tamper-evident (content hash on every audit log row).
- Accessible only to authorised personnel (role-based access control).

See `DATA_RETENTION.md` for the full retention schedule by data type.

## 7. Staff Training

### 7.1 Mandatory training

All Coterie employees, contractors, and interns must complete AML training:

- **At onboarding** — within 14 days of joining.
- **Annually** — refresher training covering new regulations, typologies, and
  internal case studies.
- **On material change** — when the employee moves into a role with AML
  responsibilities (e.g., finance, support agent with withdrawal approval
  rights, developer with production DB access).

### 7.2 Role-specific training

| Role | Additional training |
|------|---------------------|
| Compliance Officer (MLRO) | Certified AML/CFT specialist course (ACAMS or equivalent) within 6 months of appointment. |
| Finance / treasury | Withdrawal review, sanctions screening, SAR drafting. |
| Support agents | Red-flag indicators, customer-interaction scripts, tipping-off rules. |
| Engineers | How to read audit logs, how to freeze an account, data-minimisation principles. |

### 7.3 Training records

Training completion is recorded in the HR system and reviewed at the
employee's quarterly check-in. Failure to complete mandatory training within
the deadline results in suspension of system access until completed.

## 8. Reporting Obligations

### 8.1 To the Financial Intelligence Centre (FIC)

| Report | Trigger | Deadline |
|--------|---------|----------|
| SAR | Reasonable grounds to suspect ML/TF. | 24 h after decision to escalate. |
| Cash transaction report | Cash or cash-equivalent transaction ≥ 20,000 tGHS (single or linked). | Within 7 days. |
| Wire transfer report | Cross-border wire transfer ≥ 10,000 USD-equivalent. | Within 7 days. |
| Counter-terrorist-financing report | Match against UN consolidated sanctions list. | Immediately + freeze. |

### 8.2 To the Bank of Ghana

| Report | Trigger | Deadline |
|--------|---------|----------|
| Quarterly AML/CFT compliance return | Standing obligation. | Within 30 days of quarter-end. |
| Annual AML/CFT risk assessment | Standing obligation. | Within 90 days of year-end. |
| Material change notification | Change in MLRO, ownership, business model. | Within 14 days. |

### 8.3 To law enforcement

Coterie cooperates with lawful requests from the Ghana Police Service,
Economic and Organised Crime Office (EOCO), and other competent authorities.
All such requests must be:

- In writing (subpoena, court order, or formal written request).
- Logged in the `legal-requests` register with receipt acknowledged.
- Reviewed by the MLRO and (where required) external counsel before disclosure.
- Disclosed only to the extent strictly required by the request.

## 9. Internal Governance

### 9.1 Roles

- **Board of Directors** — approves the AML policy, sets the risk appetite,
  receives the annual AML report.
- **Compliance Officer / MLRO** — owns this policy, files SARs, supervises the
  compliance team, is the single point of contact with the FIC.
- **Deputy MLRO** — acts in the MLRO's absence; reviews high-risk customers.
- **Compliance Analysts** — triage alerts, perform EDD, draft SARs for MLRO
  review.
- **Engineering** — implements monitoring rules, freezes accounts, preserves
  evidence.

### 9.2 Independence

The MLRO reports directly to the Board and may not be instructed by any
executive or commercial team on whether to file a SAR. The MLRO has a right of
direct access to the FIC without prior internal approval.

### 9.3 Review

This policy is reviewed at least annually and after any:

- Material change in Coterie's business model or product set.
- Adverse inspection finding by the FIC or Bank of Ghana.
- New AML/CFT/CPF regulation or guidance note.
- Major internal incident (see `INCIDENT_RESPONSE.md`).

## 10. Penalties for Non-Compliance

Employees who breach this policy are subject to disciplinary action up to and
including dismissal. Contractors and vendors who breach this policy have their
contracts terminated. Customers who breach this policy have their accounts
closed and may be reported to the FIC.

Coterie itself is subject to regulatory sanctions by the Bank of Ghana and the
FIC for systemic AML failures, including fines, restrictions on business, and
withdrawal of licence.

---

**Contact:** `mlro@coterie.app` · `compliance@coterie.app`
