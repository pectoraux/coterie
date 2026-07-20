# Incident Response Plan

**Document owner:** Coterie Security Lead + Compliance Officer (MLRO)
**Effective date:** 2026-01-01
**Last reviewed:** 2026-07-19
**Version:** 1.0

---

## 1. Purpose

This Incident Response Plan ("the Plan") defines how Coterie detects,
classifies, responds to, communicates about, and recovers from security
and operational incidents. The objectives are:

- Minimise harm to users, employees, and the business.
- Meet Coterie's legal and regulatory obligations, including the GDPR
  72-hour breach-notification deadline and the Bank of Ghana incident-
  reporting requirement.
- Preserve evidence for forensic, legal, and insurance purposes.
- Learn from each incident via a structured post-incident review.

## 2. Severity Levels

Every incident is assigned a severity level (P1–P4) at the time of
declaration. The severity may be revised as the incident progresses.

| Level | Definition | Examples | Response target | Notify |
|-------|------------|----------|-----------------|--------|
| **P1 — Critical** | Service down, confirmed data breach, active attack in progress, or any incident with material regulatory, financial, or reputational impact. | Production DB leaked; auth bypass exploitable; PaySwap integration returning 5xx to all deposits; ransomware on a production host. | **15 minutes** from declaration. | Incident commander, comms, engineering, legal, MLRO, DPO, CEO. |
| **P2 — High** | Major feature degraded; partial data exposure; incident with significant user impact but no immediate regulatory trigger. | Withdrawals failing for a cohort of users; API rate-limiter misconfigured; KYC provider outage. | **1 hour** from declaration. | Incident commander, comms, engineering, legal (if needed). |
| **P3 — Medium** | Localised degradation; non-customer-impacting bug; minor policy violation. | A scheduled job is failing; one tenant's dashboard is broken; an alert is flapping. | **4 hours** from declaration. | Incident commander, engineering. |
| **P4 — Low** | Cosmetic issue; isolated user complaint; informational alert. | A typo in a transactional email; a single user reports a 404. | **24 hours** from declaration. | Engineering on-call. |

### 2.1 Severity escalation

Any incident may be escalated to a higher severity at any time. The
incident commander is the only role authorised to **downgrade** severity
(and only after consulting the relevant leads).

## 3. Response Team Roles

| Role | Responsibility | Primary | Backup |
|------|----------------|---------|--------|
| **Incident Commander (IC)** | Owns the incident. Coordinates the response; declares and closes the incident; assigns roles; authorises comms; runs the post-incident review. | Security Lead | CTO |
| **Communications Lead** | Drafts and approves internal, user, and regulator comms; liaises with PR; manages the status page. | Head of Marketing | IC |
| **Engineering Lead** | Triage, contain, eradicate, recover; preserves evidence; coordinates engineering on-call. | Tech Lead on-call | Senior Engineer |
| **Legal / Compliance Lead** | Assesses legal and regulatory obligations (breach notification, SAR, sanctions); liaises with external counsel. | MLRO | DPO |
| **DPO** | Owns the data-protection dimension; decides whether the incident is a notifiable personal-data breach; files notifications. | DPO | Legal |
| **Executive Sponsor** | Unblocks resources; signs off on major comms; is accountable to the Board. | CEO | COO |

For P3 and P4 incidents, the IC may hold multiple roles (e.g., IC + Eng
Lead). For P1 and P2, every role must be filled by a distinct person.

## 4. Response Timelines

### 4.1 P1 — Critical (target: 15 min)

| T+ | Action |
|----|--------|
| 0 min | On-call engineer declares P1; opens the incident channel (`#incident-p1-<date>`); pages the IC. |
| 15 min | IC acknowledges; confirms severity; assigns Engineering / Comms / Legal leads; opens a bridge call. |
| 30 min | Initial assessment: scope, impact, suspected root cause. Comms issues holding statement internally. |
| 1 hr | Containment plan in execution. DPO decides on breach-notification clock (72 h). Status page updated if user-impacting. |
| 2 hr | First external comms (if user-impacting). Regulator clock starts. |
| 4 hr | Eradication step executed; recovery plan in execution. |
| 24 hr | Recovery verified; incident declared closed OR revised plan + new ETA. |
| 72 hr | Regulator notification filed (if personal-data breach). |
| 5 business days | Post-incident review circulated to leadership. |
| 10 business days | Action items assigned with owners and due dates. |

### 4.2 P2 — High (target: 1 hr)

| T+ | Action |
|----|--------|
| 0 min | On-call declares P2; opens incident channel; pages IC. |
| 1 hr | IC acknowledges; confirms severity; assigns leads. |
| 2 hr | Initial assessment; containment plan. |
| 4 hr | Containment executed. |
| 8 hr | Recovery verified. |
| 24 hr | Incident closed OR revised plan. |
| 5 business days | Post-incident review. |

### 4.3 P3 — Medium (target: 4 hr)

| T+ | Action |
|----|--------|
| 0 min | Engineer opens incident channel; pages IC. |
| 4 hr | IC acknowledges; assigns owner. |
| 24 hr | Mitigation in place; ticket created for permanent fix. |
| 5 business days | Post-incident review (lightweight). |

### 4.4 P4 — Low (target: 24 hr)

| T+ | Action |
|----|--------|
| 0 min | Engineer opens a ticket. |
| 24 hr | Triage + fix or accept. |
| No formal review | Captured in team retro. |

## 5. Response Phases

Every incident, regardless of severity, moves through the following phases.
The IC owns the transition between phases.

### 5.1 Detect

- Alerting: Prometheus / Grafana / Sentry / LogDNA alerts.
- On-call rotation: 24/7 PagerDuty for P1/P2.
- User reports via `support@coterie.app` or in-app.
- Internal reports via `#security` Slack channel.

### 5.2 Triage

- Confirm the incident is real (not a false alarm).
- Assign initial severity.
- Assign IC.
- Open the incident channel + bridge call.
- Start the incident log (a running timeline of every action and observation).

### 5.3 Contain

- Limit the blast radius: isolate affected hosts, revoke compromised
  credentials, block malicious IPs at the WAF, disable affected features
  via feature flags.
- **Preserve evidence:** take DB snapshots, capture logs, dump memory of
  affected processes BEFORE wiping them. Tag all evidence with the
  incident ID.

### 5.4 Eradicate

- Remove the root cause: patch the vulnerability, delete the malicious
  payload, rotate the compromised credentials, fix the misconfiguration.
- Verify eradication via re-scan or re-test.

### 5.5 Recover

- Restore service from a known-good state.
- Verify recovery via the readiness check (`/api/readiness`) and the
  integrity checks (`/api/admin/integrity`).
- Monitor for recurrence for 24 hours (P1/P2) or 4 hours (P3).

### 5.6 Close

- IC declares the incident closed.
- Final comms sent.
- Incident log archived.
- Post-incident review scheduled.

## 6. Communication Templates

The Communications Lead owns external comms. Templates below are starting
points — the Comms Lead tailors them to the specific incident.

### 6.1 Internal — incident declaration (Slack `#incident-p1-<date>`)

```
🚨 P1 INCIDENT DECLARED

Title:        <short title>
Severity:     P1 (Critical)
Declared by:  <name> at <timestamp UTC>
IC:           <name>
Eng Lead:     <name>
Comms Lead:   <name>
Legal Lead:   <name>

Summary:
<one-paragraph summary of what is known>

Impact:
<who/what is affected; estimated user count; revenue impact>

Current actions:
- <action 1 — owner>
- <action 2 — owner>

Next update: <timestamp, typically T+30min>
Bridge: <video call link>
Incident log: <link>
```

### 6.2 Internal — incident update (every 30 min for P1, hourly for P2)

```
🔄 INCIDENT UPDATE — P1 — <title> — <timestamp UTC>

Status:           <investigating | containing | recovering | monitoring | closed>
Severity:         <P1 | revised>
IC:               <name>

What we know:
<new findings since last update>

What we're doing:
- <action 1 — owner — ETA>
- <action 2 — owner — ETA>

Impact (updated):
<updated impact statement>

Next update: <timestamp>
```

### 6.3 User — service degradation (status page + email to affected users)

```
Subject: [Coterie] Service degradation on <feature>

Hello,

We are writing to let you know that we are currently investigating a service
degradation affecting <feature> on Coterie. You may experience <symptoms>
while we resolve the issue.

What we know:
- The issue began at approximately <timestamp UTC>.
- It affects <scope: e.g., withdrawals to mobile money accounts>.
- Your funds are safe. <if applicable>

What we're doing:
Our engineering team has identified the cause and is working on a fix. We
expect service to be restored by <ETA UTC>.

We will update you again at <next-update timestamp> or sooner if the
situation changes.

We apologise for the inconvenience. If you have an urgent question, please
contact support@coterie.app.

— The Coterie Team
```

### 6.4 User — confirmed personal-data breach

```
Subject: [Coterie] Important security notice — please read

Hello <name>,

We are writing to inform you about a security incident that may have
affected your personal data. We want to explain what happened, what
information was involved, and what we are doing about it.

What happened:
<plain-language description of the incident, including the date of
detection and the date the incident is believed to have started>

What information was involved:
<specific categories of personal data, e.g., name, email, hashed password,
wallet balance. Be specific.>

What we are doing:
- We contained the incident on <date> by <action>.
- We have notified the Ghana Data Protection Commission and the Financial
  Intelligence Centre, as required by law.
- We have engaged an independent forensic firm to conduct a full
  investigation.
- We are <any remedial action the user should take, e.g., reset their
  password, monitor their account>.

What you should do:
- <action 1>
- <action 2>

We deeply regret this incident and the concern it may cause you. We are
committed to transparency and will provide further updates as our
investigation progresses. If you have any questions, please contact us at
privacy@coterie.app.

— The Coterie Team
```

### 6.5 Regulator — personal-data breach notification (to DPC)

```
To:        Ghana Data Protection Commission (commission@dpc.gov.gh)
From:      privacy@coterie.app
Date:      <date>
Subject:   Personal-data breach notification — Coterie Ltd. — <date of breach>

Pursuant to Section 30 of the Data Protection Act, 2012 (Act 843) and
Article 33 of the EU GDPR, Coterie Ltd. hereby notifies the Commission of
a personal-data breach.

1. Nature of the breach: <description>
2. Date of detection: <date>
3. Date the breach is believed to have started: <date>
4. Categories of personal data affected: <list>
5. Approximate number of data subjects affected: <number>
6. Approximate number of records affected: <number>
7. Likely consequences: <description>
8. Measures taken or proposed:
   - Containment: <action>
   - Mitigation: <action>
   - Notification of data subjects: <yes/no + method + date>
9. DPO contact: <name>, privacy@coterie.app, <phone>

We will provide further information as our investigation progresses.

Signed,
<Data Protection Officer>
Coterie Ltd.
```

### 6.6 Regulator — notification to Bank of Ghana / FIC (AML-relevant)

```
To:        Financial Intelligence Centre (reports@fic.gov.gh)
cc:        Bank of Ghana — Financial Stability Department
From:      mlro@coterie.app
Date:      <date>
Subject:   Incident notification — Coterie Ltd. — <short description>

Pursuant to the Anti-Money Laundering Act, 2020 (Act 1044) and the Bank of
Ghana AML/CFT/CPF Directives, Coterie Ltd. hereby notifies the FIC of an
incident that may be relevant to its AML/CFT/CPF obligations.

1. Nature of the incident: <description>
2. Date of detection: <date>
3. AML relevance: <e.g., suspected unauthorised access to KYC records;
   suspicious transaction pattern detected>
4. Accounts / transactions affected: <summary, with intent IDs and user
   IDs available on request via secure channel>
5. Containment actions: <list>
6. MLRO contact: <name>, mlro@coterie.app, <phone>

A full report will be submitted within 7 days.

Signed,
<MLRO>
Coterie Ltd.
```

## 7. Data Breach Notification (72-Hour Rule)

Under Article 33 of the EU GDPR and Section 30 of the Ghana Data Protection
Act, 2012 (Act 843), Coterie must notify the relevant supervisory authority
of a personal-data breach **without undue delay and, where feasible, not
later than 72 hours after becoming aware of it**.

### 7.1 Decision tree

```
Personal data involved?
  │
  ├─ No → operational incident; no breach notification required.
  │
  └─ Yes → "Risk to the rights and freedoms of natural persons"?
            │
            ├─ No (e.g., lost laptop with encrypted disk, no plaintext data) →
            │     document the decision in the incident log; do not notify.
            │
            └─ Yes → notify DPC within 72 h.
                      │
                      ├─ "High risk" (e.g., special-category data, large scale, identity theft likely) →
                      │     ALSO notify affected data subjects without undue delay (Article 34).
                      │
                      └─ Notify data subjects only if not already done by DPC.
```

### 7.2 Notification clock

The 72-hour clock starts when Coterie becomes **aware** of the breach — i.e.,
when any employee or contractor has a reasonable degree of certainty that a
breach has occurred. The IC and DPO jointly determine the awareness time
and record it in the incident log.

### 7.3 Documentation

Even where the decision is **not** to notify (because the breach is
unlikely to result in a risk to rights and freedoms), Coterie documents:

- The facts of the breach.
- The reasoning for non-notification.
- The person who made the decision.

This documentation is retained for **3 years** and made available to the
DPC on request.

## 8. Post-Incident Review

Every P1, P2, and significant P3 incident is followed by a post-incident
review (PIR) within 5 business days of closure.

### 8.1 PIR agenda

1. **Timeline reconstruction** — what happened, minute by minute.
2. **Impact assessment** — users affected, data affected, revenue impact,
   regulatory exposure.
3. **Root-cause analysis** — the "5 whys" or similar technique to identify
   the underlying cause (not just the proximate cause).
4. **What went well** — to reinforce good practices.
5. **What went badly** — to identify process gaps.
6. **Action items** — specific, owned, dated.

### 8.2 PIR output

The PIR produces:

- A written report (stored in the incident archive).
- A set of action items tracked in the engineering issue tracker.
- An update to this Plan, the runbook, or the relevant policy if needed.
- A summary presented at the next leadership meeting.

### 8.3 Blameless culture

PIRs are **blameless**. The goal is to improve the system, not to assign
individual fault. Action items focus on process, tooling, and training —
not on disciplining individuals (except in cases of wilful misconduct,
which is handled separately by HR).

## 9. Roles and Responsibilities Matrix

| Activity | IC | Comms | Eng | Legal | DPO | Exec |
|----------|:--:|:-----:|:---:|:-----:|:---:|:----:|
| Declare incident | ✔ | | | | | |
| Assign severity | ✔ | | consult | consult | consult | |
| Open incident channel | ✔ | | | | | |
| Page on-call | | | ✔ | | | |
| Containment decision | ✔ | | ✔ | | | |
| Public status page | | ✔ | | | | |
| Notify users | | ✔ | | review | review | sign-off (P1) |
| Notify regulator | | | | ✔ | ✔ (DPC) | sign-off (P1) |
| File SAR (if AML-relevant) | | | | ✔ (MLRO) | | |
| Authorise rollback / wipe | ✔ | | ✔ | | | |
| Declare incident closed | ✔ | | | | | |
| Run PIR | ✔ | | | | | |
| Approve PIR action items | | | ✔ | | | ✔ |

## 10. Tools and Contact List

### 10.1 Tools

| Purpose | Tool |
|---------|------|
| Incident channel | Slack `#incident-<severity>-<date>` |
| Bridge call | Zoom / Google Meet (link pinned in channel) |
| Status page | https://status.coterie.app |
| Alerting | PagerDuty (P1/P2), Slack `#alerts` (P3/P4) |
| Logging | LogDNA / Loki |
| Metrics | Prometheus / Grafana |
| Error tracking | Sentry |
| Evidence storage | Encrypted S3 bucket `coterie-incident-evidence` (write-once) |
| Incident log | Template in Notion; exported to PDF on close |

### 10.2 External contacts

| Recipient | Channel | When |
|-----------|---------|------|
| Ghana Data Protection Commission | `commission@dpc.gov.gh` | Personal-data breach, ≤ 72 h. |
| Financial Intelligence Centre | `reports@fic.gov.gh` | AML-relevant incident, ≤ 24 h. |
| Bank of Ghana — Financial Stability | `stability@bog.gov.gh` | Material operational incident affecting payment systems, ≤ 24 h. |
| PaySwap partner manager | `partner-support@payswap.com` | PaySwap integration incident. |
| External counsel | `<external counsel>` | Any P1 with legal exposure. |
| Cyber-insurer | `<insurer claims line>` | Any incident likely to result in a claim. |
| Users (status page) | https://status.coterie.app | P1/P2 user-impacting. |
| Users (direct email) | In-app + email | Confirmed personal-data breach. |

## 11. Plan Maintenance

- This Plan is reviewed at least annually by the Security Lead and MLRO.
- After every P1 incident, the Plan is reviewed and updated based on PIR
  findings.
- A tabletop exercise is run at least twice a year to practise the Plan.
- All employees are trained on the Plan at onboarding and annually.

---

**Contact:** `security@coterie.app` · `mlro@coterie.app` · `privacy@coterie.app`
