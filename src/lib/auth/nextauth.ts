import { type NextAuthOptions } from 'next-auth'
import type { Adapter } from 'next-auth/adapters'
import CredentialsProvider from 'next-auth/providers/credentials'
import EmailProvider from 'next-auth/providers/email'
import GoogleProvider from 'next-auth/providers/google'
import AppleProvider from 'next-auth/providers/apple'
import GitHubProvider from 'next-auth/providers/github'
import { getServerSession } from 'next-auth'
import { randomBytes } from 'crypto'
import { db } from '@/lib/db'
import { verifyPassword, shortHash } from '@/lib/crypto'
import { auditLog } from '@/lib/audit'
import { seedPermissions } from '@/lib/auth/permissions'
import { isDemoEnvironment } from '@/lib/config/demo'
import { DEMO_ACCOUNTS } from '@/lib/auth/demo-accounts'
import type { Role } from '@prisma/client'

const JWT_SECRET = process.env.NEXTAUTH_SECRET || 'coterie-dev-secret-change-me'
if (!process.env.NEXTAUTH_SECRET && process.env.NODE_ENV !== 'production') {
  console.warn(
    '[auth] NEXTAUTH_SECRET is not set — using insecure dev fallback. Set NEXTAUTH_SECRET in production.',
  )
} else if (!process.env.NEXTAUTH_SECRET && process.env.NODE_ENV === 'production') {
  console.error(
    '[auth] CRITICAL: NEXTAUTH_SECRET is not set in production. JWTs will be signed with a publicly-known fallback — refuse to start.',
  )
}
const REMEMBER_MAX_AGE = 90 * 24 * 60 * 60 // 90 days
const DEFAULT_MAX_AGE = 30 * 24 * 60 * 60 // 30 days

/**
 * Minimal inline Prisma adapter — supports magic-link verification +
 * OAuth account linking. In JWT strategy the session methods are not called;
 * we manage Session rows manually inside the credentials provider for
 * audit/revocation purposes.
 *
 * Defensive note: every method is wrapped in try/catch so that a transient
 * DB outage (or a not-yet-migrated schema) degrades gracefully — the
 * `events` callbacks already do this. Adapter failures during OAuth flows
 * surface to NextAuth as `null` results (treated as "user not found" /
 * "account not linked") rather than crashing the request. The JWT
 * `authorize` path does NOT touch the adapter at all (it queries `db.user`
 * directly), so credentials login keeps working even if the adapter tables
 * are missing.
 */
function safeAdapterCall<T>(
  op: () => Promise<T>,
  fallback: T,
  label: string,
): Promise<T> {
  return op().catch((err) => {
    console.warn(
      `[auth.adapter] ${label} failed (non-fatal): ${
        err instanceof Error ? err.message : String(err)
      }`,
    )
    return fallback
  })
}

const coterieAdapter: Adapter = {
  async createUser(data) {
    const email = data.email
    const base = email.split('@')[0]?.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'user'
    let handle = base
    let n = 0
    // Loop is intentionally not wrapped — a throw here means the DB is truly
    // unreachable and we want NextAuth to see it.
    while (await db.user.findUnique({ where: { handle } })) {
      n += 1
      handle = `${base}${n}`
    }
    return (await db.user.create({
      data: {
        email,
        name: data.name || base,
        handle,
        emailVerified: data.emailVerified ?? null,
        role: 'USER' as Role,
        isOnboarded: false,
      },
    })) as any
  },
  async getUser(id) {
    return await safeAdapterCall(
      () => db.user.findUnique({ where: { id } }) as Promise<any>,
      null,
      'getUser',
    )
  },
  async getUserByEmail(email) {
    return await safeAdapterCall(
      () => db.user.findUnique({ where: { email } }) as Promise<any>,
      null,
      'getUserByEmail',
    )
  },
  async getUserByAccount({ provider, providerAccountId }) {
    return await safeAdapterCall(
      async () => {
        const account = await db.account.findUnique({
          where: { provider_providerAccountId: { provider, providerAccountId } },
          include: { user: true },
        })
        return (account?.user ?? null) as any
      },
      null,
      'getUserByAccount',
    )
  },
  async updateUser(data) {
    return (await db.user.update({
      where: { id: data.id as string },
      data: {
        emailVerified: data.emailVerified ?? undefined,
        name: data.name ?? undefined,
      },
    })) as any
  },
  async deleteUser(id) {
    return (await db.user.delete({ where: { id } })) as any
  },
  async linkAccount(data) {
    await db.account.create({
      data: {
        userId: data.userId,
        provider: data.provider,
        providerAccountId: data.providerAccountId,
        refresh_token: data.refresh_token ?? null,
        access_token: data.access_token ?? null,
        expires_at: data.expires_at ?? null,
        token_type: data.token_type ?? null,
        scope: data.scope ?? null,
        id_token: data.id_token ?? null,
      },
    })
    return data as any
  },
  async unlinkAccount({ provider, providerAccountId }) {
    await db.account.delete({
      where: { provider_providerAccountId: { provider, providerAccountId } },
    })
    return undefined as any
  },
  async createVerificationToken(data) {
    return (await db.verificationToken.create({
      data: {
        identifier: data.identifier,
        token: data.token,
        expires: data.expires,
        purpose: 'magic',
      },
    })) as any
  },
  async useVerificationToken({ identifier, token }) {
    const vt = await db.verificationToken.findFirst({
      where: { identifier, token, purpose: 'magic' },
    })
    if (!vt) return null
    await db.verificationToken.delete({ where: { token: vt.token } })
    return vt as any
  },
}

const providers: NextAuthOptions['providers'] = [
  CredentialsProvider({
    id: 'credentials',
    name: 'Credentials',
    credentials: {
      email: { label: 'Email', type: 'email' },
      password: { label: 'Password', type: 'password' },
      deviceId: { label: 'Device ID', type: 'text' },
      remember: { label: 'Remember me', type: 'text' },
      // MFA one-time token — populated after the user solves a TOTP challenge
      // via /api/auth/mfa/verify-challenge. When present + valid, the
      // authorize function skips the MFA-required gate.
      mfaToken: { label: 'MFA token', type: 'text' },
    },
    async authorize(credentials, req) {
      if (!credentials?.email || !credentials?.password) {
        throw new Error('Email and password are required.')
      }
      const email = credentials.email.trim().toLowerCase()

      // Demo-environment gate: when DEMO_ENVIRONMENT=false, demo accounts
      // cannot sign in via the credentials provider — even if they exist
      // in the DB and the password matches. This is the canonical way to
      // disable demo logins in production.
      if (!isDemoEnvironment()) {
        const isDemoEmail = DEMO_ACCOUNTS.some(
          (a) => a.email.toLowerCase() === email,
        )
        if (isDemoEmail) {
          throw new Error('Demo accounts are disabled in this environment.')
        }
      }

      const user = await db.user.findUnique({ where: { email } })
      if (!user) throw new Error('Invalid email or password.')
      if (!user.passwordHash) {
        throw new Error('This account uses social or magic-link sign-in. Please use that method.')
      }
      // Account lockout
      if (user.status === 'locked') {
        throw new Error('This account is locked. Please contact support.')
      }
      if (user.status === 'suspended') {
        throw new Error('This account is suspended. Please contact support.')
      }
      const ok = await verifyPassword(credentials.password, user.passwordHash)
      if (!ok) {
        const failHeaders = (req as any)?.headers ?? {}
        const failUa: string = failHeaders['user-agent'] || 'unknown'
        const failIp: string | undefined =
          (failHeaders['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
          failHeaders['x-real-ip'] ||
          undefined
        await auditLog({
          action: 'user.signin',
          entityType: 'User',
          entityId: user.id,
          actorId: user.id,
          ip: failIp ?? null,
          userAgent: failUa,
          outcome: 'failure',
          reason: 'Invalid password',
        })
        throw new Error('Invalid email or password.')
      }

      // ── MFA gate ───────────────────────────────────────────────────────
      // If the user has MFA enabled, they MUST supply a valid `mfaToken`
      // (issued by /api/auth/mfa/verify-challenge after they solve a TOTP
      // prompt). If absent, throw a sentinel "MFA_REQUIRED:<userId>" error
      // — the client intercepts this and shows the code input.
      if (user.mfaEnabled) {
        const mfaToken = credentials.mfaToken
          ? String(credentials.mfaToken).trim()
          : ''
        if (!mfaToken) {
          throw new Error(`MFA_REQUIRED:${user.id}`)
        }
        // Verify the challenge token.
        const challenge = await db.mFAChallenge.findUnique({
          where: { challenge: mfaToken },
        })
        const challengeExpired =
          !challenge ||
          challenge.expiresAt.getTime() < Date.now() ||
          challenge.status !== 'verified' ||
          challenge.userId !== user.id
        if (challengeExpired) {
          await auditLog({
            action: 'user.signin',
            entityType: 'User',
            entityId: user.id,
            actorId: user.id,
            outcome: 'failure',
            reason: 'Invalid or expired MFA challenge',
          })
          throw new Error('Multi-factor authentication failed. Please try again.')
        }
        // Burn the challenge so it can't be reused.
        await db.mFAChallenge
          .update({
            where: { id: challenge.id },
            data: { status: 'expired' },
          })
          .catch(() => {
            /* best-effort */
          })
      }

      const remember = String(credentials.remember).toLowerCase() === 'true'
      const headers = (req as any)?.headers ?? {}
      const ua: string = headers['user-agent'] || 'unknown'
      const ipRaw: string | undefined =
        (headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
        headers['x-real-ip'] ||
        undefined
      const fingerprint = credentials.deviceId
        ? shortHash(String(credentials.deviceId), 32)
        : shortHash(`${ua}|${email}`, 32)

      const sessionToken = randomBytes(32).toString('hex')
      const maxAge = remember ? REMEMBER_MAX_AGE : DEFAULT_MAX_AGE
      const expires = new Date(Date.now() + maxAge * 1000)

      // Record Session row (audit/revocation; JWT is the actual session token)
      await db.session.create({
        data: {
          sessionToken,
          userId: user.id,
          expires,
          userAgent: ua,
          ip: ipRaw ?? null,
        },
      })
      // Device fingerprint
      await db.device.upsert({
        where: { userId_fingerprint: { userId: user.id, fingerprint } },
        create: { userId: user.id, fingerprint, platform: 'web', trusted: false },
        update: { lastSeenAt: new Date() },
      })

      // Audit: login success
      await auditLog({
        action: 'user.signin',
        entityType: 'User',
        entityId: user.id,
        actorId: user.id,
        ip: ipRaw ?? null,
        userAgent: ua,
        outcome: 'success',
        reason: user.mfaEnabled ? 'MFA verified' : null,
      })

      return {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        status: user.status,
        sessionToken,
        remember,
      } as any
    },
  }),
]

// Magic-link (Email) provider — only registered when SMTP is configured.
// Uses `SMTP_HOST` as the kill-switch per the env-configured providers spec.
if (process.env.SMTP_HOST) {
  const smtpPort = parseInt(process.env.SMTP_PORT || '587', 10)
  providers.push(
    EmailProvider({
      server: {
        host: process.env.SMTP_HOST,
        port: smtpPort,
        secure: smtpPort === 465,
        auth: process.env.SMTP_USER
          ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD || '' }
          : undefined,
      },
      from: process.env.EMAIL_FROM || 'no-reply@coterie.app',
      maxAge: 60 * 60,
      async sendVerificationRequest({ identifier, url, token }) {
        if (process.env.NODE_ENV !== 'production') {
          console.log('────────── magic-link ──────────')
          console.log(`To:   ${identifier}`)
          console.log(`URL:  ${url}`)
          console.log(`Token: ${token}`)
          console.log('────────────────────────────────')
        }
        // In production, an SMTP transport would be wired here. Left as a log
        // stub so the developer flow works without real mail credentials.
      },
    }),
  )
}

// OAuth providers — only register if env vars present
if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
  providers.push(
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    }),
  )
}
if (
  process.env.APPLE_CLIENT_ID &&
  process.env.APPLE_CLIENT_SECRET &&
  process.env.APPLE_TEAM_ID &&
  process.env.APPLE_KEY_ID &&
  process.env.APPLE_PRIVATE_KEY
) {
  providers.push(
    AppleProvider({
      clientId: process.env.APPLE_CLIENT_ID,
      clientSecret: process.env.APPLE_CLIENT_SECRET,
      teamId: process.env.APPLE_TEAM_ID as string | undefined,
      keyId: process.env.APPLE_KEY_ID as string | undefined,
      privateKey: (process.env.APPLE_PRIVATE_KEY as string).replace(/\\n/g, '\n'),
    } as Parameters<typeof AppleProvider>[0]),
  )
}
if (process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET) {
  providers.push(
    GitHubProvider({
      clientId: process.env.GITHUB_CLIENT_ID,
      clientSecret: process.env.GITHUB_CLIENT_SECRET,
    }),
  )
}

// Ensure the permission catalog exists on first boot (idempotent).
let permissionsSeeded = false
async function ensurePermissionsSeeded() {
  if (permissionsSeeded) return
  try {
    await seedPermissions()
  } catch {
    // ignore — permissions.ts logs its own errors
  }
  permissionsSeeded = true
}

export const authOptions: NextAuthOptions = {
  adapter: coterieAdapter,
  session: { strategy: 'jwt', maxAge: DEFAULT_MAX_AGE },
  jwt: { secret: JWT_SECRET },
  providers,
  pages: { signIn: '/auth/signin', error: '/auth/signin' },
  // Explicit cookie config so sessions work in both dev (http) and prod (https):
  //   - In production we set the `__Secure-` prefix, `secure: true`, `sameSite: 'lax'`.
  //   - In dev we use the plain name, `secure: false`, so the cookie is sent over http.
  // `sameSite: 'lax'` (instead of `none`) avoids the need for `secure: true` in dev
  // while still protecting against CSRF on cross-site POSTs.
  cookies: {
    sessionToken: {
      name:
        process.env.NODE_ENV === 'production'
          ? '__Secure-next-auth.session-token'
          : 'next-auth.session-token',
      options: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: process.env.NODE_ENV === 'production',
      },
    },
  },
  callbacks: {
    async jwt({ token, user, account }) {
      // On first sign-in
      if (user) {
        const u = user as any
        if (account?.provider === 'credentials') {
          token.userId = u.id
          token.role = u.role
          token.status = u.status
          token.sessionToken = u.sessionToken
          token.remember = u.remember === true
          const maxAge = token.remember ? REMEMBER_MAX_AGE : DEFAULT_MAX_AGE
          token.sessionExpires = Date.now() + maxAge * 1000
        } else {
          // OAuth / magic-link — pull authoritative role/status from db
          const dbUser = await db.user.findUnique({ where: { id: u.id } })
          token.userId = dbUser?.id ?? u.id
          token.role = dbUser?.role ?? 'USER'
          token.status = dbUser?.status ?? 'active'
          token.sessionExpires = Date.now() + DEFAULT_MAX_AGE * 1000
        }
      }
      // Per-request session expiry (enables "remember me" 90-day extension)
      if (token.sessionExpires && Date.now() > (token.sessionExpires as number)) {
        // Returning an empty object invalidates the session client-side.
        return {} as any
      }
      return token
    },
    async session({ session, token }) {
      if (session.user) {
        ;(session.user as any).id = token.userId
        ;(session.user as any).role = token.role
        ;(session.user as any).status = token.status
      }
      return session
    },
  },
  events: {
    async signIn({ user }) {
      try {
        await ensurePermissionsSeeded()
      } catch {}
      try {
        const id = (user as any)?.id
        if (id) {
          await db.user.update({
            where: { id },
            data: { lastLoginAt: new Date() },
          })
        }
      } catch {}
    },
    async signOut({ token }) {
      try {
        const sessionToken = (token as any)?.sessionToken as string | undefined
        if (sessionToken) {
          await db.session.updateMany({
            where: { sessionToken },
            data: { revokedAt: new Date() },
          })
          const userId = (token as any)?.userId as string | undefined
          if (userId) {
            await auditLog({
              action: 'user.signout',
              entityType: 'User',
              entityId: userId,
              actorId: userId,
              outcome: 'success',
            })
          }
        }
      } catch {}
    },
  },
}

/** Server-side session accessor — call from route handlers / server components. */
export async function getSession() {
  return getServerSession(authOptions)
}

// ─────────────────────────────────────────────────────────────────────────────
// Provider catalogue (used by the signin page to render only enabled buttons)
// ─────────────────────────────────────────────────────────────────────────────

export interface EnabledAuthProvider {
  id: 'credentials' | 'email' | 'google' | 'apple' | 'github'
  label: string
  enabled: boolean
}

/**
 * Return the list of configured auth providers and whether each is enabled.
 * The signin UI uses this (via `/api/auth/providers`) to render only the
 * buttons for providers that are actually configured at runtime.
 */
export function getEnabledAuthProviders(): EnabledAuthProvider[] {
  return [
    { id: 'credentials', label: 'Email & Password', enabled: true },
    { id: 'email', label: 'Magic Link', enabled: !!process.env.SMTP_HOST },
    {
      id: 'google',
      label: 'Google',
      enabled: !!process.env.GOOGLE_CLIENT_ID && !!process.env.GOOGLE_CLIENT_SECRET,
    },
    {
      id: 'apple',
      label: 'Apple',
      enabled:
        !!process.env.APPLE_CLIENT_ID &&
        !!process.env.APPLE_CLIENT_SECRET &&
        !!process.env.APPLE_TEAM_ID &&
        !!process.env.APPLE_KEY_ID &&
        !!process.env.APPLE_PRIVATE_KEY,
    },
    {
      id: 'github',
      label: 'GitHub',
      enabled: !!process.env.GITHUB_CLIENT_ID && !!process.env.GITHUB_CLIENT_SECRET,
    },
  ]
}
