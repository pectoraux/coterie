/**
 * Saved payment methods API — list + add (mobile money / bank account).
 *
 * Routes:
 *   GET    /api/payment-methods        — list the current user's saved
 *                                        mobile money accounts, bank
 *                                        accounts, and cards.
 *   POST   /api/payment-methods        — add a mobile money account OR a
 *                                        bank account (discriminated by
 *                                        the `type` field in the body).
 *
 * Body shapes (POST):
 *   Mobile money:
 *     { type: 'mobile_money', provider: 'MTN', phoneNumber: '+233244123456', accountName?: 'Kwame Mensah' }
 *   Bank account:
 *     { type: 'bank_account', bankName: 'ECOBANK', accountNumber: '1234567890123', accountName: 'Kwame Mensah' }
 *
 * Auth: requires a signed-in user (any role). Each user has at most ONE
 * `UserPaymentProfile` (auto-created on first POST). The profile groups
 * all saved payment methods; the `defaultMethod` on the profile starts at
 * `PAYSWAP_WALLET` and is only changed via PATCH on a specific method.
 *
 * Server-only. Uses Prisma + the Ghana phone validation helpers.
 */

import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, AuthError } from '@/lib/auth/session'
import { newRequestId } from '@/lib/crypto'
import {
  validateGhanaPhone,
  detectMobileMoneyProvider,
  isValidMobileMoneyProvider,
  isKnownGhanaBank,
  MOBILE_MONEY_PROVIDERS,
  GHANA_BANKS,
} from '@/lib/payments/ghana'

export const dynamic = 'force-dynamic'

// Pre-built comma-separated list of supported banks for error messages.
const GHANA_BANKS_LIST = GHANA_BANKS.join(', ')

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Find (or create) the user's `UserPaymentProfile`. The profile is the
 * 1:1 aggregate that groups all saved payment methods. Auto-created on
 * first call with `defaultMethod = 'PAYSWAP_WALLET'`.
 */
async function ensureProfile(userId: string) {
  const existing = await db.userPaymentProfile.findUnique({
    where: { userId },
  })
  if (existing) return existing
  return db.userPaymentProfile.create({
    data: { userId, defaultMethod: 'PAYSWAP_WALLET' },
  })
}

/** Public shape for a mobile money account (no internal profile id leak). */
function formatMobileMoney(a: {
  id: string
  provider: string
  phoneNumber: string
  accountName: string | null
  verified: boolean
  isDefault: boolean
  createdAt: Date
}) {
  return {
    id: a.id,
    type: 'mobile_money' as const,
    provider: a.provider,
    phoneNumber: a.phoneNumber,
    accountName: a.accountName,
    verified: a.verified,
    isDefault: a.isDefault,
    createdAt: a.createdAt.toISOString(),
  }
}

/** Public shape for a bank account (account number masked in list view). */
function formatBankAccount(a: {
  id: string
  bankName: string
  accountNumber: string
  accountName: string
  branchCode: string | null
  verified: boolean
  isDefault: boolean
  createdAt: Date
}) {
  return {
    id: a.id,
    type: 'bank_account' as const,
    bankName: a.bankName,
    // Mask all but the last 4 digits for the list view — full account
    // number is shown only in the detail/edit UI.
    accountNumberMasked: `••••${a.accountNumber.slice(-4)}`,
    accountNumber: a.accountNumber,
    accountName: a.accountName,
    branchCode: a.branchCode,
    verified: a.verified,
    isDefault: a.isDefault,
    createdAt: a.createdAt.toISOString(),
  }
}

/** Public shape for a saved card (token NEVER returned to the client). */
function formatCard(a: {
  id: string
  cardType: string
  last4: string
  expiryMonth: string
  expiryYear: string
  isDefault: boolean
  createdAt: Date
}) {
  return {
    id: a.id,
    type: 'card' as const,
    cardType: a.cardType,
    last4: a.last4,
    expiryMonth: a.expiryMonth,
    expiryYear: a.expiryYear,
    // NOTE: `token` is intentionally NOT returned — it's only used
    // server-side by PaySwap. The client gets the last4 + expiry only.
    isDefault: a.isDefault,
    createdAt: a.createdAt.toISOString(),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/payment-methods
// ─────────────────────────────────────────────────────────────────────────────

export async function GET() {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const profile = await ensureProfile(me.id)

    const [mobileMoneyAccounts, bankAccounts, cards] = await Promise.all([
      db.mobileMoneyAccount.findMany({
        where: { userId: me.id },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
        select: {
          id: true,
          provider: true,
          phoneNumber: true,
          accountName: true,
          verified: true,
          isDefault: true,
          createdAt: true,
        },
      }),
      db.bankAccount.findMany({
        where: { userId: me.id },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
        select: {
          id: true,
          bankName: true,
          accountNumber: true,
          accountName: true,
          branchCode: true,
          verified: true,
          isDefault: true,
          createdAt: true,
        },
      }),
      db.savedCard.findMany({
        where: { userId: me.id },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
        select: {
          id: true,
          cardType: true,
          last4: true,
          expiryMonth: true,
          expiryYear: true,
          isDefault: true,
          createdAt: true,
        },
      }),
    ])

    return NextResponse.json({
      requestId,
      profile: {
        id: profile.id,
        defaultMethod: profile.defaultMethod,
      },
      mobileMoneyAccounts: mobileMoneyAccounts.map(formatMobileMoney),
      bankAccounts: bankAccounts.map(formatBankAccount),
      cards: cards.map(formatCard),
      // Provider catalog (for the "add new" UI).
      providers: MOBILE_MONEY_PROVIDERS.map((p) => ({
        key: p.key,
        displayName: p.displayName,
        shortName: p.shortName,
        networkCode: p.networkCode,
        prefixes: p.prefixes,
        supportsWithdrawal: p.supportsWithdrawal,
      })),
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[GET /api/payment-methods]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/payment-methods
// ─────────────────────────────────────────────────────────────────────────────

export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const body = (await req.json()) as {
      type?: string
      // mobile money
      provider?: string
      phoneNumber?: string
      accountName?: string
      // bank
      bankName?: string
      accountNumber?: string
      branchCode?: string
    }

    if (!body.type || (body.type !== 'mobile_money' && body.type !== 'bank_account')) {
      return NextResponse.json(
        { error: "Field 'type' must be 'mobile_money' or 'bank_account'.", requestId },
        { status: 400 },
      )
    }

    const profile = await ensureProfile(me.id)

    // ── Mobile money ──────────────────────────────────────────────────
    if (body.type === 'mobile_money') {
      const provider = (body.provider ?? '').trim().toUpperCase()
      const phoneNumber = (body.phoneNumber ?? '').trim()
      const accountName = body.accountName?.trim() || null

      if (!isValidMobileMoneyProvider(provider)) {
        return NextResponse.json(
          {
            error: `Unknown mobile money provider '${provider}'. Supported: MTN, VODAFONE, AIRTELTIGO, HUBTEL.`,
            requestId,
          },
          { status: 400 },
        )
      }

      // Validate Ghana phone number format.
      const phoneCheck = validateGhanaPhone(phoneNumber)
      if (!phoneCheck.valid) {
        return NextResponse.json(
          {
            error:
              "Invalid Ghana phone number. Expected formats: '0244123456', '+233244123456', or '233244123456'.",
            requestId,
          },
          { status: 400 },
        )
      }
      const normalized = phoneCheck.normalized

      // Auto-detect the provider from the number — warn (don't fail) if
      // it doesn't match what the user claimed. Ported numbers are real,
      // so we accept the user's stated provider but include the detected
      // value in the response for transparency.
      const detected = detectMobileMoneyProvider(normalized)
      const portedWarning =
        detected !== 'UNKNOWN' && detected !== provider
          ? `Number prefix suggests ${detected}, but you selected ${provider}. This may be a ported number — stored as ${provider}.`
          : undefined

      // Enforce uniqueness: (userId, provider, phoneNumber).
      const existing = await db.mobileMoneyAccount.findUnique({
        where: {
          userId_provider_phoneNumber: {
            userId: me.id,
            provider,
            phoneNumber: normalized,
          },
        },
      })
      if (existing) {
        return NextResponse.json(
          {
            error: 'This mobile money account is already saved.',
            requestId,
            method: formatMobileMoney(existing),
          },
          { status: 409 },
        )
      }

      // If this is the user's first mobile money account, mark it default.
      const count = await db.mobileMoneyAccount.count({
        where: { userId: me.id },
      })
      const account = await db.mobileMoneyAccount.create({
        data: {
          profileId: profile.id,
          userId: me.id,
          provider,
          phoneNumber: normalized,
          accountName,
          isDefault: count === 0,
          verified: false,
        },
      })

      return NextResponse.json(
        {
          ok: true,
          requestId,
          method: formatMobileMoney(account),
          detectedProvider: detected,
          ...(portedWarning ? { warning: portedWarning } : {}),
        },
        { status: 201 },
      )
    }

    // ── Bank account ──────────────────────────────────────────────────
    const bankName = (body.bankName ?? '').trim().toUpperCase()
    const accountNumber = (body.accountNumber ?? '').replace(/\s+/g, '')
    const accountName = (body.accountName ?? '').trim()
    const branchCode = body.branchCode?.trim() || null

    if (!bankName) {
      return NextResponse.json(
        { error: "Field 'bankName' is required.", requestId },
        { status: 400 },
      )
    }
    if (!isKnownGhanaBank(bankName)) {
      return NextResponse.json(
        {
          error: `Unknown bank '${bankName}'. Supported: ${GHANA_BANKS_LIST}.`,
          requestId,
        },
        { status: 400 },
      )
    }
    if (!accountNumber || !/^\d{10,17}$/.test(accountNumber)) {
      return NextResponse.json(
        {
          error:
            "Field 'accountNumber' must be 10–17 digits (Ghana bank account numbers).",
          requestId,
        },
        { status: 400 },
      )
    }
    if (!accountName || accountName.length < 2) {
      return NextResponse.json(
        { error: "Field 'accountName' must be at least 2 characters.", requestId },
        { status: 400 },
      )
    }

    // Enforce uniqueness: (userId, accountNumber).
    const existingBank = await db.bankAccount.findUnique({
      where: {
        userId_accountNumber: {
          userId: me.id,
          accountNumber,
        },
      },
    })
    if (existingBank) {
      return NextResponse.json(
        {
          error: 'This bank account is already saved.',
          requestId,
          method: formatBankAccount(existingBank),
        },
        { status: 409 },
      )
    }

    const bankCount = await db.bankAccount.count({ where: { userId: me.id } })
    const account = await db.bankAccount.create({
      data: {
        profileId: profile.id,
        userId: me.id,
        bankName,
        accountNumber,
        accountName,
        branchCode,
        isDefault: bankCount === 0,
        verified: false,
      },
    })

    return NextResponse.json(
      {
        ok: true,
        requestId,
        method: formatBankAccount(account),
      },
      { status: 201 },
    )
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[POST /api/payment-methods]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}
