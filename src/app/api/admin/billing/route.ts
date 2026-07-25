import { NextResponse } from 'next/server'
import { requirePermission, AuthError } from '@/lib/auth/session'
import { getBillingAnalytics } from '@/lib/billing'
export const dynamic = 'force-dynamic'
export async function GET(req: Request) {
  try {
    await requirePermission('admin.finance.manage')
    const url = new URL(req.url)
    const from = new Date(url.searchParams.get('from') || Date.now() - 30*86400000)
    const to = new Date(url.searchParams.get('to') || Date.now())
    const analytics = await getBillingAnalytics(from, to)
    return NextResponse.json(analytics)
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Admin required' }, { status })
  }
}
