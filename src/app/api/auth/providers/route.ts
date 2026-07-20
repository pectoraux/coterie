import { NextResponse } from 'next/server'
import { getEnabledAuthProviders } from '@/lib/auth/nextauth'

export const dynamic = 'force-dynamic'

export async function GET() {
  return NextResponse.json({ providers: getEnabledAuthProviders() })
}
