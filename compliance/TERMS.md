# Terms of Service

**Effective date:** 2026-01-01
**Last updated:** 2026-07-19
**Version:** 1.0
**Governing law:** Republic of Ghana

---

## 1. Acceptance of Terms

By creating a Coterie account, accessing the Coterie platform, or using any
Coterie service (collectively, the "Service"), you agree to be bound by
these Terms of Service ("Terms") and the documents they incorporate by
reference:

- `PRIVACY_POLICY.md` — how we handle your personal data.
- `AML_POLICY.md` and `KYC_POLICY.md` — anti-money-laundering and identity
  verification requirements.
- `DATA_RETENTION.md` — how long we keep your data.

If you do not agree to these Terms, you must not access or use the Service.

If you are entering into these Terms on behalf of a company or other legal
entity, you represent that you have the authority to bind that entity, and
"you" and "your" refer to both you and that entity.

## 2. Description of Service

Coterie is a partnership platform that enables verified individuals to
discover, apply to, and form paid partnerships with each other; to subscribe
to profiles; to enter into swaps and lotteries; and to send and receive
twin tokens (a platform-internal ledger currency denominated in tUSD / tGHS)
via wallet deposits, withdrawals, and transfers.

The Service includes:

- A consumer web application at https://coterie.app.
- Wallet infrastructure (deposits, withdrawals, peer-to-peer transfers)
  operated in partnership with PaySwap, our regulated payment service
  provider.
- A merchant platform for businesses that accept twin-token payments.
- A public developer API (`/api/v1/...`) for programmatic access.
- Identity verification (KYC) and risk-scoring infrastructure.

Coterie is not a bank, a money transmitter, or a securities exchange. Twin
tokens are a platform-internal accounting unit and are not a cryptocurrency,
security, or financial instrument.

## 3. User Obligations

You agree that you will:

- **Provide accurate information.** All information you provide at
  registration and ongoing (name, email, phone, identity documents, payment
  method details) must be accurate, current, and complete.
- **Keep your credentials secure.** You are responsible for safeguarding
  your password, MFA secret, and API keys, and for all activity that occurs
  under your account.
- **Use the Service lawfully.** You will not use the Service for any
  purpose that violates applicable law, including Ghanaian law, the law of
  your jurisdiction, and the laws applicable to financial transactions.
- **Be at least 18 years old.** By using the Service you represent that
  you are at least 18 years of age.
- **Cooperate with verification.** You will complete the KYC tier required
  for the transactions you wish to perform (see `KYC_POLICY.md`) and will
  re-verify when required.
- **Respect other users.** You will not harass, defraud, deceive, or
  otherwise harm other users of the Service.

## 4. Account Registration and Verification

- To use paid features of the Service, you must register an account with a
  valid email address and phone number (Tier 1 KYC).
- For transactions exceeding the Tier 1 monthly volume cap (500 tGHS), you
  must complete Tier 2 KYC (government-issued ID verification).
- For unlimited transactions and merchant settlement, you must complete
  Tier 3 KYC (proof of address + source of funds).
- Coterie reserves the right to refuse registration, suspend, or close any
  account at any time, with or without cause, subject to the notice
  provisions in §11.
- You may have at most one personal account. Multiple accounts created to
  evade limits, fees, or sanctions will be closed and the balances forfeited.

## 5. Payment Terms

### 5.1 Twin tokens

Twin tokens (tUSD, tGHS) are the accounting unit used inside the Service.
They are pegged 1:1 to the corresponding fiat currency but are not fiat
currency themselves and are not redeemable for fiat except via the
withdrawal flow described below.

### 5.2 Deposits and withdrawals

- **Deposits** are processed via PaySwap. The twin-token amount credited to
  your wallet equals the fiat amount you paid, minus any PaySwap processing
  fee disclosed at the time of deposit.
- **Withdrawals** are processed via PaySwap to your registered mobile-money
  account or bank account. Withdrawals are subject to a withdrawal fee
  (see §5.4) and may be delayed by risk-engine review (see `AML_POLICY.md`).
- Withdrawals above 1,000 tGHS may require additional review and approval
  by our finance team.

### 5.3 Platform fees

Coterie charges the following fees, configurable in the admin fee-config
table (`PlatformFee`):

| Fee type | Rate | Notes |
|----------|------|-------|
| Payment | 1.0 % | Applied to each wallet transaction. |
| Withdrawal | 0.5 % | Applied to each withdrawal. |
| Merchant settlement | 2.5 % | Applied to the gross amount of each merchant settlement. |
| Subscription | 0 % | Subscription payments are not subject to a separate platform fee; the plan price is the gross price. |

Fees may be changed by Coterie on 30 days' notice via in-app notification
and email. Changes do not affect transactions already initiated.

### 5.4 Subscription fees

Subscription plans are described in §6. The plan price is the gross price
you pay; there is no additional platform fee on subscription payments.

### 5.5 Taxes

You are responsible for any taxes due on transactions you carry out via the
Service, including income tax, VAT, and transaction taxes. Coterie does not
withhold taxes on your behalf except where required by law.

## 6. Partnership Subscriptions

### 6.1 Plans

Coterie offers subscription plans to profile owners and subscribers,
billed monthly or yearly. The current plans and prices are listed at
`/api/plans` and on the pricing page.

### 6.2 Auto-renewal

- All paid subscriptions **auto-renew** at the end of each billing period
  (monthly or yearly) using the payment method on file.
- You may cancel auto-renewal at any time via the in-app settings or
  `POST /api/subscription` with `cancelAtPeriodEnd=true`. Cancellation
  takes effect at the end of the current period — you retain access until
  then.
- If you do not cancel before the period ends, your subscription renews
  and your payment method is charged.

### 6.3 Upgrades and downgrades

- **Upgrades** take effect immediately; you are charged a prorated amount
  for the remainder of the current period.
- **Downgrades** take effect at the end of the current period; you retain
  the higher-tier features until then.

### 6.4 Refunds

- Subscription payments are **non-refundable** except where required by
  law or where Coterie is at fault (e.g., service outage > 24 hours).
- You may request a refund within 14 days of a payment by contacting
  `support@coterie.app`. Refund requests are evaluated case-by-case.

### 6.5 Free plan

The free plan is provided at no cost and includes the features described
at `/api/plans`. Coterie may modify or discontinue the free plan on 30
days' notice.

## 7. Prohibited Activities

You will not, and will not assist any third party to:

1. **Commit fraud.** Including but not limited to: submitting false identity
   documents, using stolen payment methods, chargeback abuse, or
   impersonating another person.
2. **Launder money or finance terrorism.** Including structuring
   transactions to evade thresholds, layering through multiple accounts,
   or processing funds you know or suspect to be the proceeds of crime.
   See `AML_POLICY.md` for the full framework.
3. **Distribute illegal content.** Including child sexual abuse material,
   content that infringes intellectual property, content that incites
   violence, or content that is illegal under Ghanaian law.
4. **Circumvent sanctions.** Including transacting with any person or
   entity on the UN, EU, OFAC, or Bank of Ghana sanctions lists.
5. **Abuse the API.** Including: scraping at a rate that degrades the
   service for other users, attempting to circumvent rate limits, sharing
   your API key with multiple applications, or using the API to build a
   competing service.
6. **Reverse-engineer or compromise security.** Including decompiling the
   app, probing for vulnerabilities without authorisation, or attempting
   to access data you are not authorised to access.
7. **Use the Service for any unlawful, harmful, or fraudulent purpose.**

Violation of any of the above may result in immediate account suspension
or closure, forfeiture of balances, and reporting to the relevant
authorities.

## 8. Intellectual Property

### 8.1 Coterie's IP

The Service, including the Coterie name, logo, software, documentation,
and design, is owned by Coterie and protected by Ghanaian and
international intellectual-property laws. You may not copy, modify,
distribute, or create derivative works from the Service without our
prior written consent.

### 8.2 Your content

You retain ownership of any content you upload to the Service (profile
photos, bio, messages, etc.). You grant Coterie a worldwide,
non-exclusive, royalty-free licence to use, host, store, reproduce, and
display that content for the purpose of operating the Service.

You represent that you have the rights to upload the content you upload
and that doing so does not infringe any third party's rights.

### 8.3 Feedback

If you provide feedback or suggestions about the Service, Coterie may use
them without restriction or compensation to you.

## 9. Limitation of Liability

To the maximum extent permitted by law:

- The Service is provided **"as is"** and **"as available"**, without
  warranty of any kind, express or implied, including the warranties of
  merchantability, fitness for a particular purpose, and non-infringement.
- Coterie is **not liable** for any indirect, incidental, special,
  consequential, or punitive damages, or any loss of profits or revenues,
  arising out of your use of the Service.
- Coterie's **aggregate liability** for any claim arising out of or
  relating to these Terms or the Service is limited to the greater of
  (a) the amount you paid to Coterie in the 12 months preceding the
  claim, or (b) 100 tUSD.
- Coterie is **not liable** for the acts or omissions of other users,
  including fraud, non-payment, or breach of a partnership agreement.

Nothing in these Terms excludes or limits liability that cannot be
excluded or limited under applicable law (e.g., liability for gross
negligence or wilful misconduct).

## 10. Indemnification

You agree to indemnify and hold harmless Coterie, its officers, directors,
employees, and agents from any claim, demand, loss, or damages (including
reasonable attorneys' fees) arising out of:

- Your breach of these Terms.
- Your violation of applicable law.
- Your infringement of a third party's rights.
- Any dispute between you and another user of the Service.

Coterie will notify you promptly of any claim for which indemnity is
sought and will reasonably cooperate in your defence. You may not settle
any claim without Coterie's prior written consent.

## 11. Termination

### 11.1 Termination by you

You may close your account at any time via the in-app settings. Closure
takes effect after a 30-day grace period during which you may recover
the account. After the grace period, your personal data is hard-deleted
in accordance with `PRIVACY_POLICY.md` and `DATA_RETENTION.md`.

### 11.2 Termination by Coterie

Coterie may suspend or close your account immediately, without notice,
if:

- You violate these Terms, especially §7 (Prohibited Activities).
- Coterie is required to do so by law (e.g., a sanctions match, a court
  order, or a regulatory direction).
- Your account is the subject of a SAR and Coterie is required to freeze
  the funds.

Coterie may close your account for any other reason on 30 days' notice,
refunding any unused subscription balance.

### 11.3 Effect of termination

- Your wallet balance (if any) will be returned to you via PaySwap to
  your registered withdrawal method, minus any fees owed to Coterie and
  any amounts subject to legal hold.
- Your subscription ends; no further charges are made.
- Your profile and listings are removed from discovery.
- Provisions of these Terms that by their nature should survive
  termination (including §5.3, §8, §9, §10, §12) do survive.

## 12. Dispute Resolution

### 12.1 Governing law

These Terms and any dispute arising out of or relating to them are
governed by the laws of the **Republic of Ghana**, without regard to its
conflict-of-laws principles.

### 12.2 Informal resolution

Before filing a formal dispute, you agree to contact us at
`legal@coterie.app` and attempt to resolve the matter informally for
30 days.

### 12.3 Arbitration

If the dispute is not resolved informally within 30 days, it will be
submitted to **final and binding arbitration** administered by the
Ghana Arbitration Centre under its Commercial Arbitration Rules. The
arbitration will be conducted in Accra, in English. The arbitrator may
not consolidate the arbitration with any other arbitration.

The arbitral award may be entered in any court of competent jurisdiction.

### 12.4 Class-action waiver

You and Coterie agree that each may bring claims against the other only
in an individual capacity and not as a plaintiff or class member in any
purported class, consolidated, or representative proceeding.

### 12.5 Small-claims exception

Notwithstanding §12.3, you may bring an individual action in any
small-claims court of competent jurisdiction.

### 12.6 Injunctive relief

Coterie may seek injunctive or other equitable relief in any court of
competent jurisdiction to protect its intellectual property or
confidential information, without waiving the right to arbitration for
any other claim.

## 13. Modifications to These Terms

Coterie may modify these Terms at any time. Material changes take effect
30 days after we notify you by email and in-app banner. Non-material
changes (e.g., typographical corrections) take effect immediately on
publication.

If you continue to use the Service after the effective date of a material
change, you are deemed to have accepted the new Terms. If you do not
accept a material change, you may close your account before the effective
date without penalty.

## 14. Miscellaneous

- **Entire agreement.** These Terms, together with the documents
  incorporated by reference, constitute the entire agreement between you
  and Coterie regarding the Service.
- **Severability.** If any provision of these Terms is held to be
  unenforceable, the remaining provisions remain in full force and effect.
- **Waiver.** No failure or delay by Coterie in enforcing any right will
  be deemed a waiver of that right.
- **Assignment.** You may not assign these Terms without Coterie's prior
  written consent. Coterie may assign these Terms in connection with a
  merger, acquisition, or sale of assets.
- **Force majeure.** Coterie is not liable for any delay or failure to
  perform due to causes beyond its reasonable control, including natural
  disasters, war, terrorism, or action by a governmental authority.
- **Notices.** Notices to you will be sent by email to the address on
  your account. Notices to Coterie should be sent to `legal@coterie.app`.

## 15. Contact

- **General support:** `support@coterie.app`
- **Legal:** `legal@coterie.app`
- **Privacy / DPO:** `privacy@coterie.app`
- **Compliance / MLRO:** `compliance@coterie.app`
- **Postal:** Coterie Ltd., Independence Avenue, Accra, Ghana.

---

**Document control:**

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 1.0 | 2026-01-01 | Legal | Initial publication. |
| 1.0 | 2026-07-19 | Legal | Annual review — no material changes. |
