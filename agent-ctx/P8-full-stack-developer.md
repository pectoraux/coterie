---
Task ID: P8
Agent: full-stack-developer
Task: Build verification services + meeting verification (real architecture with platform adapters)

Work Log:
- Read prior context: worklog.md, prisma/schema.prisma (VerificationRequest / VerificationAppointment / VerificationEvidence / VerificationResult / VerificationBadge / VerificationProvider / VerificationAgent / Meeting / MeetingAuditLog), state-machines.ts (`advanceVerification` exported — NOT `advanceVerificationRequest`; aliased in import to match spec), crypto.ts (`contentHash`, `signProof(payload, secret)`, `safeEqual`, `shortHash`, `newIdempotencyKey`), audit.ts, notifications/index.ts (`notify(userId, payload, opts?)` — does NOT honor `tx` for `notification.create`, so post-commit only), events/bus.ts (`eventBus.append(tx, ev)`), state-machine.ts (transition throws `InvalidTransitionError` on illegal source states).
- Confirmed `VerificationAgent` schema has only `userId String @unique` — NO `user` relation (had to manual-join User rows in `listAgents`).
- Confirmed `AppConfig` interface (`src/lib/types.ts`) has no meeting-specific fields → defined a local `AppConfig` const in meeting-service.ts (env-overridable) for `meetingProofTtlHours` / `meetingMinDistanceM` / `meetingMinDurationSec`, plus `MEETING_PROOF_SECRET`.

Files written:
1. `/home/z/my-project/src/lib/domain-engine/verification-service.ts` (1070 lines)
   - `export const verificationService` (singleton)
   - `VerificationError` class (code, statusCode, details) — mirrors `RatingEngineError` pattern.
   - `requestVerification(userId, category, idempotencyKey, actorId?)` — idempotent on `idempotencyKey` (returns existing row if hit); blocks duplicate active requests per (user, category) with `ACTIVE_REQUEST_EXISTS` 409; cost map exported as `VERIFICATION_CATEGORY_COSTS` (std 45, height 15, weight 15, photography 120, video 200, appearance 60); `expiresAt = now + 90d`; emits `VerificationRequested`; audit row `verification.request`.
   - `scheduleAppointment({ requestId, agentId?, scheduledAt, location?, actorId? })` — creates `VerificationAppointment` (status='scheduled'), advances `requested → scheduled` via state machine (which emits `VerificationAppointmentScheduled`), stamps `agentId` + `provider='coterie-agent'` on the request; post-commit notifies user + agent (best-effort).
   - `assignAgent(requestId, agentId, actorId?)` — sets `agentId` on the request + attaches to any unassigned scheduled appointments.
   - `startVerification(requestId, agentId)` — guards that `agentId` matches the assigned agent (or assigns if none); advances `scheduled → in_progress`.
   - `submitEvidence({ requestId, kind, storageRef, uploadedBy, privateAccess? })` — creates `VerificationEvidence` with `hash = contentHash(storageRef)`; medical reports (category='std') forced `privateAccess=true` regardless of caller input; does NOT advance state (evidence is incremental).
   - `completeVerification({ requestId, value, rawScore?, passed, notes, issuedBy, provider? })` — if state is `in_progress`, first advances `→ submitted`, then `→ verified` (passed) or `→ rejected` (!passed). The state-machine `verify` onEnter hook creates the `VerificationResult` row AND upserts the `VerificationBadge` (status='verified', provider, issuedAt, expiresAt — `expiresAt` set only for std (90d) / video (365d) via `VERIFICATION_BADGE_TTL_DAYS` map). Emits `VerificationCompleted` (via state machine). Post-commit notifies the user. Audit row `verification.completed.verified` / `verification.completed.rejected`.
   - `expireVerifications()` — for each badge where `status='verified' AND expiresAt < now`: set badge status='expired'; if linked request is in a legal 'expire' source state (requested/scheduled/in_progress/submitted), call `advanceVerification('expire')` (state machine emits `VerificationExpired`); else (terminal verified/rejected/etc.) directly update request state → 'expired' AND emit `VerificationExpired` manually via `eventBus.append`. Audit row `verification.expired`. Returns count.
   - `reverify(userId, category, actorId?)` — throws `NOT_EXPIRED` 409 if no expired badge exists; else calls `requestVerification` with a fresh `newIdempotencyKey('reverify')`.
   - `listProviders(category?)` — Prisma findMany on `VerificationProvider` (active=true, optional category filter).
   - `listAgents(region?)` — fetches `VerificationAgent` rows + User rows separately (no `user` relation on the model), stitches them in-memory, filters by region substring client-side (SQLite can't query JSON).
   - `getVerificationHistory(userId)` — returns all requests (with evidence METADATA only — `storageRef` is omitted from the select) + result + badges. Never exposes evidence content.
   - All mutations inside `db.$transaction`; emits outbox events via state machine or `eventBus.append`; writes audit logs via `auditLog({ tx })`; notifications post-commit via `notifyBestEffort` (never throws).

2. `/home/z/my-project/src/lib/domain-engine/meeting-service.ts` (1184 lines)
   - `export interface ProximityAdapter` — `startScan / stopScan / onDeviceFound(cb) / getGpsPosition / exchangeChallenge(peerDeviceId, challenge) / stop`.
   - `export class WebProximityAdapter implements ProximityAdapter` — DEV FALLBACK: simulates BLE discovery via `setInterval` emitting fake devices every 2s; uses `navigator.geolocation.getCurrentPosition` (only available in secure browser contexts — server-side throws `GEOLOCATION_UNAVAILABLE`); `exchangeChallenge` derives a deterministic response (`web-` + shortHash) and signs it with `MEETING_PROOF_SECRET` via `signProof` so the proof pipeline validates end-to-end without native code.
   - `export class NativeProximityAdapterStub implements ProximityAdapter` — throws `MeetingError` (code `NATIVE_ADAPTER_NOT_IMPLEMENTED`, 501) on every call. Placeholder for iOS CoreBluetooth / Android BLE bridge implementations.
   - `export interface MeetingProof` — `{ meetingId, initiatorId, receiverId, distanceM, durationSec, gpsInitiator, gpsReceiver, bleRssi, challenge, response, signature, proofHash, createdAt, expiresAt }`.
   - `export class MeetingVerificationService`:
     * `initiateMeeting(partnershipId, initiatorId, receiverId, actorId?)` — creates `Meeting` (state='pending'), generates 256-bit hex `challenge`, `expiresAt = now + AppConfig.meetingProofTtlHours`; writes `created` audit-log row; emits `MeetingInitiated`; audit row `meeting.initiate`. Returns `{ meeting, challenge }`.
     * `beginHandshake(meetingId, peerDeviceId, adapter=this.adapter)` — advances `pending → handshaking`; calls `adapter.exchangeChallenge(peerDeviceId, meeting.challenge)` to obtain `{ response, signature }`; persists via `advanceMeeting('handshake', { challenge, response, signature })`; writes `handshake` audit-log row. Adapter errors are caught and surfaced as `HANDSHAKE_FAILED` 502 with the failure recorded in the audit log.
     * `beginMeasurement(meetingId)` — advances `handshaking → measuring`; writes `proximity_ok` audit-log row.
     * `submitProof(meetingId, proof: Partial<MeetingProof>, actorId?)` — idempotent (returns existing state for already-verified/synced/failed meetings). Recomputes `proofHash = contentHash(proofPayload)` and `signature = signProof(proofPayload, MEETING_PROOF_SECRET)`, then validates: `distanceM <= AppConfig.meetingMinDistanceM`, `durationSec >= AppConfig.meetingMinDurationSec`, `proofHash` matches (constant-time via `safeEqual`), `signature` matches (constant-time). On valid: advances `measuring → verified` (state machine writes `verified` audit row + sets all proof fields + emits `MeetingVerified`), then immediately advances `verified → syncing → synced` (simulated background sync) with `sync_started` / `sync_completed` audit-log rows; post-commit notifies both initiator + receiver. On invalid: advances `→ failed` with `failureReason=flags.join(';')`, emits `MeetingFailed`, stores fraud flags as JSON on `meeting.fraudFlags`, writes `fraud_detected` audit-log row. Uses Prisma-spread pattern for the nullable `Json` GPS fields (Prisma's `Json?` rejects raw `null` — must use `Prisma.JsonNull` or omit; we omit when null).
     * `detectFraud(meetingId)` — battery of plausibility checks: GPS pair within 5m (haversine), both within 1km of profile location (looked up via Partnership → Profile), BLE rssi > -100 dBm, duration ≥ minDurationSec, signature recomputed and compared (constant-time), no prior verified meeting for same partnership+day (Prisma `findFirst` with `NOT: { id }` + `verifiedAt` day-bounds). Returns `{ fraud: boolean, flags: string[] }`.
     * `syncMeeting(meetingId)` — if state is `verified`, advances `→ syncing` first; then advances `syncing → synced`; writes `sync_started` / `sync_completed` audit-log rows. `MeetingSynced` is intentionally NOT a domain event (per spec — only a `MeetingAuditLog` audit row). Audit row `meeting.synced`.
     * `expireMeetings()` — for each meeting in `{pending, handshaking, measuring}` with `expiresAt < now`, advances `→ expired` + writes `expired` audit-log row. Returns count.
     * `getAuditLog(meetingId)` — returns `MeetingAuditLog` rows ordered ascending by createdAt.
     * `getProof(meetingId)` — returns the signed `MeetingProof` (for the partnership's audit trail); throws `PROOF_NOT_AVAILABLE` 409 if state isn't `verified`/`syncing`/`synced`.
   - `setProximityAdapter(adapter)` — swap the active adapter (e.g. when the native bridge initialises).
   - `export const meetingService = new MeetingVerificationService(new WebProximityAdapter())` — default singleton.
   - `export function setProximityAdapter(adapter)` — module-level convenience that delegates to `meetingService.setProximityAdapter`.

Type-check & lint:
- `bun run lint` → exit 0 (clean).
- `bunx tsc --noEmit` → no errors in either new file (other pre-existing project errors remain unchanged).
- Fixed two issues caught by tsc:
  1. meeting-service.ts: `t.meeting.update({ data: { gpsInitiator: ... as object | null } })` — Prisma `Json?` field type rejects raw `null`. Replaced with conditional spread (`...(gpsInitiator ? { gpsInitiator: gpsInitiator as object } : {})`).
  2. verification-service.ts: `advanceVerificationRequest('expire', { actorId: null })` — `VerificationTransitionCtx.actorId` is `string | undefined`, not nullable. Removed the `actorId: null` (just pass `{}`).
  3. verification-service.ts: `db.verificationAgent.findMany({ include: { user: ... } })` — `VerificationAgent` model has NO `user` relation (only `userId` FK). Rewrote `listAgents` to fetch User rows separately and stitch them in-memory.

Notes for downstream agents:
- `meetingService` is a singleton with the WebProximityAdapter by default. Native app shells should call `setProximityAdapter(new NativeBleAdapter())` at boot.
- `submitProof` is fully idempotent — re-submitting returns the existing state without re-validating.
- All notifications are post-commit / best-effort — they never block business logic or roll back the tx.
- The `verify` transition's onEnter hook creates the `VerificationResult` + upserts the `VerificationBadge` inside the caller's transaction — no need to duplicate those writes in the service.
- `completeVerification` accepts an optional `provider` override; otherwise defaults to `request.provider ?? 'coterie-agent'`.
