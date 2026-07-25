import type { NextAuthOptions } from 'next-auth'
import CredentialsProvider from 'next-auth/providers/credentials'
import { db } from '@/lib/db'
import { verifyPassword } from '@/lib/crypto'

const JWT_SECRET = process.env.NEXTAUTH_SECRET || 'coterie-dev-secret-change-me'

export const authOptions: NextAuthOptions = {
  session: { strategy: 'jwt', maxAge: 30 * 24 * 60 * 60 },
  jwt: { secret: JWT_SECRET },
  pages: { signIn: '/auth/signin', error: '/auth/signin' },
  providers: [
    CredentialsProvider({
      name: 'credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null
        const email = credentials.email.trim().toLowerCase()
        const user = await db.user.findUnique({ where: { email } })
        if (!user || !user.passwordHash) return null
        if (user.status === 'suspended' || user.status === 'locked') return null
        const ok = await verifyPassword(credentials.password, user.passwordHash)
        if (!ok) return null
        return { id: user.id, email: user.email, name: user.name, role: user.role as string, status: user.status }
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.userId = (user as any).id
        token.role = (user as any).role
        token.status = (user as any).status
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
      try { await db.user.update({ where: { id: (user as any).id }, data: { lastLoginAt: new Date() } }) } catch {}
    },
  },
}

export function getEnabledAuthProviders() {
  return [
    { id: 'credentials', label: 'Email & Password', enabled: true },
    { id: 'email', label: 'Magic Link', enabled: !!process.env.SMTP_HOST },
    { id: 'google', label: 'Google', enabled: !!process.env.GOOGLE_CLIENT_ID },
    { id: 'apple', label: 'Apple', enabled: !!process.env.APPLE_CLIENT_ID },
    { id: 'github', label: 'GitHub', enabled: !!process.env.GITHUB_CLIENT_ID },
  ]
}

export async function getSession() {
  const { getServerSession } = await import('next-auth')
  return getServerSession(authOptions)
}
