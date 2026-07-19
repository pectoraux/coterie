import { type NextAuthOptions, type Adapter } from 'next-auth'
import CredentialsProvider from 'next-auth/providers/credentials'
import EmailProvider from 'next-auth/providers/email'
import GoogleProvider from 'next-auth/providers/google'
import AppleProvider from 'next-auth/providers/apple'
import GitHubProvider from 'next-auth/providers/github'
import { getServerSession } from 'next-auth'
import { randomBytes } from 'crypto'
import { db } from '@/lib/db'
import { verifyPassword, shortHash } from '@/lib/crypto'
import { seedPermissions } from '@/lib/auth/permissions'
import type { Role } from '@prisma/client'

const JWT_SECRET = process.env.NEXTAUTH_SECRET || 'coterie-dev-secret-change-me'
const REMEMBER_MAX_AGE = 90 * 24 * 60 * 60 // 90 days
const DEFAULT_MAX_AGE = 30 * 24 * 60 * 60 // 30 days

/**
 * Minimal inline Prisma adapter — supports magic-link verification +
 * OAuth account linking. In JWT strategy the session methods are not called;
 * we manage Session rows manually inside the credentials provider for
 * audit/revocation purposes.
 */
const coterieAdapter: Adapter = {
  async createUser(data) {
    const email = data.email
    const base = email.split('@')[0]?.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'user'
    let handle = base
    let n = 0
    while (await db.user.findUnique({ where: { handle } })) {
      n += 1
      handle = `${base}${n}`
    }
    return await db.user.create({
      data: {
        email,
        name: data.name || base,
        handle,
        emailVerified: data.emailVerified ?? null,
        role: 'USER' as Role,
        isOnboarded: false,
      },
    }) as any
  },
  async getUser(id) {
    return (await db.user.findUnique({ where: { id } })) as any
  },
  async getUserByEmail(email) {
    return (await db.user.findUnique({ where: { email } })) as any
  },
  async getUserByAccount({ provider, providerAccountId }) {
    const account = await db.account.findUnique({
      where: { provider_providerAccountId: { provider, providerAccountId } },
      include: { user: true },
    })
    return (account?.user ?? null) as any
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
    },
    async authorize(credentials, req) {
      if (!credentials?.email || !credentials?.password) {
        throw new Error('Email and password are required.')
      }
      const email = credentials.email.trim().toLowerCase()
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
      if (!ok) throw new Error('Invalid email or password.')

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
  EmailProvider({
    server: process.env.EMAIL_SERVER
      ? JSON.parse(process.env.EMAIL_SERVER)
      : { host: 'localhost', port: 1025 },
    from: process.env.EMAIL_FROM || 'no-reply@coterie.app',
    maxAge: 60 * 60,
    async sendVerificationRequest({ identifier, url, token }) {
      // Token row already persisted via coterieAdapter.createVerificationToken
      if (process.env.NODE_ENV !== 'production') {
        console.log('────────── magic-link ──────────')
        console.log(`To:   ${identifier}`)
        console.log(`URL:  ${url}`)
        console.log(`Token: ${token}`)
        console.log('────────────────────────────────')
      }
    },
  }),
]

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
      teamId: process.env.APPLE_TEAM_ID,
      keyId: process.env.APPLE_KEY_ID,
      privateKey: process.env.APPLE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    }),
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
  pages: { signIn: '/auth/signin' },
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
        }
      } catch {}
    },
  },
}

/** Server-side session accessor — call from route handlers / server components. */
export async function getSession() {
  return getServerSession(authOptions)
}
