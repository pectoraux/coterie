/**
 * StateMachine — a generic, reusable finite-state-machine engine.
 *
 * The machine itself is STATELESS: the caller always passes the current state
 * into `transition` / `canTransition`. This makes a single machine instance
 * safe to share across many concurrent aggregate instances (which is exactly
 * what the domain layer needs — one `applicationMachine` serves every
 * Application row).
 *
 * Transition selection:
 *  1. Collect every transition whose `event` matches and whose `from` either
 *     is `'*'` or includes the current state.
 *  2. If no candidate exists → throw `InvalidTransitionError` (code
 *     `INVALID_TRANSITION`).
 *  3. For each candidate in declaration order, run its optional `guard`:
 *       - guard returns `true`            → chosen.
 *       - guard returns `false`           → try next candidate.
 *       - guard returns a `string`        → throw `InvalidTransitionError`
 *                                          (code `GUARD_REJECTED`) carrying
 *                                          that string as the message.
 *       - no guard                        → chosen.
 *  4. If no candidate passes its guard → throw `InvalidTransitionError`
 *     (code `GUARD_FAILED`).
 *  5. Call the chosen transition's optional `onEnter(ctx)` (awaited).
 *  6. Return `{ next, changed }`.
 *
 * Errors thrown by guards (strings) and onEnter are surfaced as
 * `InvalidTransitionError` so callers can map them to HTTP 409 reliably.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Transition shape
// ─────────────────────────────────────────────────────────────────────────────

export interface Transition<
  S extends string,
  E extends string,
  C = unknown,
> {
  /** Source state(s). `'*'` matches any state. */
  from: S[] | '*'
  /** The event that triggers this transition. */
  event: E
  /** Target state. */
  to: S
  /**
   * Optional guard. Return `true` to allow, `false` to skip to the next
   * candidate, or a `string` to reject with that message (thrown as
   * `InvalidTransitionError` with code `GUARD_REJECTED`).
   */
  guard?: (ctx: C) => boolean | string
  /** Optional side-effect invoked after the transition is chosen. */
  onEnter?: (ctx: C) => void | Promise<void>
}

// ─────────────────────────────────────────────────────────────────────────────
// Hooks
// ─────────────────────────────────────────────────────────────────────────────

export interface StateMachineHooks<
  S extends string,
  E extends string,
  C = unknown,
> {
  /** Invoked after a transition is chosen but before `onEnter`. */
  onBeforeTransition?: (
    from: S,
    event: E,
    to: S,
    ctx: C,
  ) => void | Promise<void>
  /** Invoked after `onEnter` completes successfully. */
  onAfterTransition?: (
    from: S,
    event: E,
    to: S,
    ctx: C,
  ) => void | Promise<void>
  /** Invoked when no legal transition is found (before throwing). */
  onInvalidTransition?: (
    from: S,
    event: E,
    ctx: C,
  ) => void | Promise<void>
}

// ─────────────────────────────────────────────────────────────────────────────
// InvalidTransitionError
// ─────────────────────────────────────────────────────────────────────────────

export type InvalidTransitionCode =
  | 'INVALID_TRANSITION'
  | 'GUARD_REJECTED'
  | 'GUARD_FAILED'

export interface InvalidTransitionErrorInit {
  machine: string
  from: string
  event: string
  code?: InvalidTransitionCode
  message: string
}

export class InvalidTransitionError extends Error {
  readonly code: InvalidTransitionCode
  readonly statusCode = 409
  readonly machine: string
  readonly from: string
  readonly event: string

  constructor(init: InvalidTransitionErrorInit) {
    super(init.message)
    this.name = 'InvalidTransitionError'
    this.code = init.code ?? 'INVALID_TRANSITION'
    this.machine = init.machine
    this.from = init.from
    this.event = init.event
    // Restore prototype chain (Error subclass quirk under ES5 targets).
    Object.setPrototypeOf(this, InvalidTransitionError.prototype)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// StateMachine
// ─────────────────────────────────────────────────────────────────────────────

export interface TransitionResult<S extends string> {
  next: S
  changed: boolean
}

export class StateMachine<
  S extends string,
  E extends string,
  C = unknown,
> {
  readonly name: string
  readonly initial: S
  private readonly transitions: ReadonlyArray<Transition<S, E, C>>
  private readonly hooks?: StateMachineHooks<S, E, C>

  constructor(
    name: string,
    initial: S,
    transitions: Transition<S, E, C>[],
    hooks?: StateMachineHooks<S, E, C>,
  ) {
    this.name = name
    this.initial = initial
    this.transitions = Object.freeze([...transitions]) as ReadonlyArray<
      Transition<S, E, C>
    >
    this.hooks = hooks
  }

  /** List the events legally actionable from `current` (ignores guards). */
  availableEvents(current: S): E[] {
    const out = new Set<E>()
    for (const t of this.transitions) {
      if (t.from === '*' || t.from.includes(current)) out.add(t.event)
    }
    return [...out]
  }

  /** True iff a transition rule exists for (current, event). Ignores guards. */
  canTransition(current: S, event: E): boolean {
    for (const t of this.transitions) {
      if (t.event !== event) continue
      if (t.from === '*' || t.from.includes(current)) return true
    }
    return false
  }

  /**
   * Validate + execute a transition. Throws `InvalidTransitionError` on any
   * illegal transition or guard rejection. Returns `{ next, changed }` where
   * `changed` is false only when the chosen target equals the current state.
   */
  async transition(
    current: S,
    event: E,
    ctx: C,
  ): Promise<TransitionResult<S>> {
    const candidates = this.transitions.filter(
      (t) =>
        t.event === event &&
        (t.from === '*' || t.from.includes(current)),
    )

    if (candidates.length === 0) {
      await this.hooks?.onInvalidTransition?.(current, event, ctx)
      throw new InvalidTransitionError({
        machine: this.name,
        from: current,
        event,
        code: 'INVALID_TRANSITION',
        message: `No transition from "${current}" on event "${event}" in machine "${this.name}".`,
      })
    }

    let chosen: Transition<S, E, C> | null = null
    for (const t of candidates) {
      if (!t.guard) {
        chosen = t
        break
      }
      const result = t.guard(ctx)
      if (result === true) {
        chosen = t
        break
      }
      if (typeof result === 'string') {
        await this.hooks?.onInvalidTransition?.(current, event, ctx)
        throw new InvalidTransitionError({
          machine: this.name,
          from: current,
          event,
          code: 'GUARD_REJECTED',
          message: result,
        })
      }
      // result === false → try next candidate
    }

    if (!chosen) {
      await this.hooks?.onInvalidTransition?.(current, event, ctx)
      throw new InvalidTransitionError({
        machine: this.name,
        from: current,
        event,
        code: 'GUARD_FAILED',
        message: `Transition from "${current}" on event "${event}" in machine "${this.name}" was blocked by a guard.`,
      })
    }

    await this.hooks?.onBeforeTransition?.(current, event, chosen.to, ctx)
    if (chosen.onEnter) {
      await chosen.onEnter(ctx)
    }
    const changed = chosen.to !== current
    await this.hooks?.onAfterTransition?.(current, event, chosen.to, ctx)
    return { next: chosen.to, changed }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// defineStateMachine — declarative factory returning a frozen machine
// ─────────────────────────────────────────────────────────────────────────────

export interface StateMachineConfig<
  S extends string,
  E extends string,
  C = unknown,
> {
  name: string
  initial: S
  transitions: Transition<S, E, C>[]
  hooks?: StateMachineHooks<S, E, C>
}

export function defineStateMachine<
  S extends string,
  E extends string,
  C = unknown,
>(
  config: StateMachineConfig<S, E, C>,
): StateMachine<S, E, C> {
  const machine = new StateMachine<S, E, C>(
    config.name,
    config.initial,
    config.transitions,
    config.hooks,
  )
  // Freeze the instance so callers cannot accidentally mutate the rule set
  // or swap the transitions array. The machine is stateless, so freezing is
  // safe — no internal mutation happens during `transition`.
  return Object.freeze(machine) as StateMachine<S, E, C>
}
