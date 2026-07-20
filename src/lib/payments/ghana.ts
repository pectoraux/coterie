/**
 * Ghana mobile money + phone validation helpers.
 *
 * Coterie's Ghana launch supports four mobile money providers:
 *   • MTN MoMo           — prefixes 024, 054, 055 (and +233 equivalents).
 *   • Vodafone / Telecel — prefixes 020, 050.
 *   • AirtelTigo         — prefixes 026, 056, 027, 057.
 *   • Hubtel             — aggregator (accepts any Ghana number; we tag it
 *                          as HUBTEL only when the user explicitly chooses
 *                          Hubtel as the rail, not via auto-detection).
 *
 * Phone numbers are stored in E.164 format (`+233XXXXXXXXX`, 12 digits
 * including the leading +). The `normalizeGhanaPhone` helper converts
 * any of the common Ghana formats to E.164:
 *
 *   "0244123456"      → "+233244123456"
 *   "233244123456"    → "+233244123456"
 *   "+233244123456"   → "+233244123456"  (no-op)
 *   "050 123 4567"    → "+233501234567"  (whitespace stripped)
 *
 * Validation rules:
 *   - Country code: +233 or leading 0 (Ghana).
 *   - Length: 9 significant digits after the country code / leading 0.
 *   - Prefix: matches one of the known MNO ranges above (otherwise the
 *     number is valid Ghana format but the provider is "UNKNOWN").
 *
 * Server-only. Pure functions — safe to call from any context.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Provider catalog
// ─────────────────────────────────────────────────────────────────────────────

export interface MobileMoneyProviderInfo {
  /** Canonical provider key (matches `MobileMoneyAccount.provider`). */
  key: 'MTN' | 'VODAFONE' | 'AIRTELTIGO' | 'HUBTEL'
  /** Human-readable display name. */
  displayName: string
  /** Short label for UI chips. */
  shortName: string
  /** MNO network code (used by PaySwap to route the charge). */
  networkCode: string
  /** Phone-number prefixes (with leading 0) that route to this provider. */
  prefixes: string[]
  /** Brand colour (Tailwind class) for UI badges. */
  color: string
  /** Whether this provider supports both deposit AND withdrawal. */
  supportsWithdrawal: boolean
}

/**
 * The four supported Ghana mobile money providers, in display order.
 *
 * NOTE: `HUBTEL` is an aggregator, not an MNO — it accepts any Ghana
 * number. It's included in the catalog so users can explicitly choose
 * Hubtel as the rail, but `detectMobileMoneyProvider` never auto-detects
 * a number as HUBTEL (it always picks the underlying MNO).
 */
export const MOBILE_MONEY_PROVIDERS: readonly MobileMoneyProviderInfo[] = [
  {
    key: 'MTN',
    displayName: 'MTN Mobile Money',
    shortName: 'MTN',
    networkCode: 'mtn-gh',
    prefixes: ['024', '054', '055'],
    color: 'bg-yellow-500',
    supportsWithdrawal: true,
  },
  {
    key: 'VODAFONE',
    displayName: 'Vodafone Cash (Telecel)',
    shortName: 'Telecel',
    networkCode: 'vodafone-gh',
    prefixes: ['020', '050'],
    color: 'bg-red-600',
    supportsWithdrawal: true,
  },
  {
    key: 'AIRTELTIGO',
    displayName: 'AirtelTigo Money',
    shortName: 'AT',
    networkCode: 'airteltigo-gh',
    prefixes: ['026', '056', '027', '057'],
    color: 'bg-blue-600',
    supportsWithdrawal: true,
  },
  {
    key: 'HUBTEL',
    displayName: 'Hubtel (aggregator)',
    shortName: 'Hubtel',
    networkCode: 'hubtel-gh',
    prefixes: [], // aggregator — accepts any Ghana number
    color: 'bg-emerald-600',
    supportsWithdrawal: false, // Hubtel is deposit-only via PaySwap
  },
] as const

/** Lookup a provider by its canonical key. */
export function getMobileMoneyProvider(
  key: string,
): MobileMoneyProviderInfo | undefined {
  return MOBILE_MONEY_PROVIDERS.find((p) => p.key === key)
}

/** True if `key` is one of the four supported providers. */
export function isValidMobileMoneyProvider(key: string): boolean {
  return MOBILE_MONEY_PROVIDERS.some((p) => p.key === key)
}

// ─────────────────────────────────────────────────────────────────────────────
// Phone normalization + validation
// ─────────────────────────────────────────────────────────────────────────────

/** Ghana country code (E.164). */
export const GHANA_COUNTRY_CODE = '+233'

/** Number of significant digits in a Ghana mobile number (after the leading 0 / +233). */
const GHANA_MOBILE_DIGIT_COUNT = 9

/**
 * Normalize a Ghana phone number to E.164 format (`+233XXXXXXXXX`).
 *
 * Accepts:
 *   - `0244123456`        (local, leading 0)
 *   - `233244123456`      (international without +)
 *   - `+233244123456`     (E.164, no-op)
 *   - `050 123 4567`      (with whitespace)
 *   - `+233 50 123 4567`  (with whitespace)
 *
 * Returns the empty string if the input cannot be parsed as a Ghana number
 * (caller should treat that as a validation failure rather than using the
 * raw input).
 */
export function normalizeGhanaPhone(phone: string): string {
  if (!phone || typeof phone !== 'string') return ''
  // Strip all whitespace, dashes, parentheses.
  const cleaned = phone.replace(/[\s\-()]/g, '')
  if (!cleaned) return ''

  // +233...
  if (cleaned.startsWith('+233')) {
    const rest = cleaned.slice(4)
    return rest.length === GHANA_MOBILE_DIGIT_COUNT && /^\d+$/.test(rest)
      ? `+233${rest}`
      : ''
  }
  // 233... (no +)
  if (cleaned.startsWith('233')) {
    const rest = cleaned.slice(3)
    return rest.length === GHANA_MOBILE_DIGIT_COUNT && /^\d+$/.test(rest)
      ? `+233${rest}`
      : ''
  }
  // 0... (local)
  if (cleaned.startsWith('0')) {
    const rest = cleaned.slice(1)
    return rest.length === GHANA_MOBILE_DIGIT_COUNT && /^\d+$/.test(rest)
      ? `+233${rest}`
      : ''
  }
  return ''
}

/**
 * Detect the mobile money provider from a Ghana phone number.
 *
 * Looks up the 3-digit prefix (after normalising to local `0XX…` form)
 * against the MNO prefix table. Returns the canonical provider key
 * (`'MTN'` | `'VODAFONE'` | `'AIRTELTIGO'`) or `'UNKNOWN'` if the prefix
 * doesn't match any known MNO.
 *
 * NEVER returns `'HUBTEL'` — Hubtel is an aggregator and the underlying
 * MNO is always preferred for auto-detection.
 */
export function detectMobileMoneyProvider(phone: string): string {
  const normalized = normalizeGhanaPhone(phone)
  if (!normalized) return 'UNKNOWN'
  // normalized is +233XXXXXXXXX — convert to local 0XX… form for prefix lookup.
  const local = '0' + normalized.slice(4)
  const prefix = local.slice(0, 3)
  for (const p of MOBILE_MONEY_PROVIDERS) {
    if (p.key === 'HUBTEL') continue // aggregator — never auto-detected
    if (p.prefixes.includes(prefix)) return p.key
  }
  return 'UNKNOWN'
}

/**
 * Validate a Ghana phone number.
 *
 * Returns:
 *   - `{ valid: true, normalized: '+233...', provider: 'MTN' | 'VODAFONE' | ... | 'UNKNOWN' }`
 *     on success. `provider` is the auto-detected MNO (`UNKNOWN` if the
 *     number is a valid Ghana format but the prefix doesn't match a known
 *     MNO — e.g. a landline or a new MNO range we haven't catalogued yet).
 *   - `{ valid: false, normalized: '', provider: undefined }` on failure.
 *
 * The `provider` field is informational — callers that need to store the
 * provider should accept it from the user (via the `provider` field in
 * the POST body) and verify it matches `detectMobileMoneyProvider` only
 * as a UX hint, not a hard constraint (the user may know something we
 * don't, e.g. a ported number).
 */
export function validateGhanaPhone(phone: string): {
  valid: boolean
  normalized: string
  provider?: string
} {
  const normalized = normalizeGhanaPhone(phone)
  if (!normalized) return { valid: false, normalized: '' }
  const provider = detectMobileMoneyProvider(normalized)
  return { valid: true, normalized, provider }
}

// ─────────────────────────────────────────────────────────────────────────────
// Bank catalog (Ghana)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Major Ghanaian banks supported for bank transfers. The list is not
 * exhaustive — `validateBankName` accepts any non-empty string, but the
 * UI uses this catalog for the autocomplete dropdown.
 */
export const GHANA_BANKS: readonly string[] = [
  'ECOBANK',
  'GCB',
  'ABSA',
  'STANBIC',
  'ZENITH',
  'CALBANK',
  'FIDELITY',
  'UMB',
  'ADB',
  'SCB',
  'BOG',
  'UBA',
  'GTBANK',
  'ACCESS',
  'FNB',
  'REPBANK',
] as const

/** True if `bankName` is in the Ghana bank catalog (case-insensitive). */
export function isKnownGhanaBank(bankName: string): boolean {
  const upper = (bankName ?? '').trim().toUpperCase()
  return GHANA_BANKS.includes(upper as (typeof GHANA_BANKS)[number])
}
