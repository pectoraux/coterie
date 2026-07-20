import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth/session'
import { getBillingAnalytics } from '@/lib/billing'
export const dynamic = 'force-dynamic'
export async function GET(req: Request) { try { await requireAdmin(); const url = new URL(req.url); const from = new Date(url.searchParams.get('from') || Date.now() - 30*86400000); const to = new Date(url.searchParams.get('to') || Date.now()); const analytics = await getBillingAnalytics(from, to); return NextResponse.json(analytics) } catch { return NextResponse.json({ error: 'Admin required' }, { status: 403 }) } }
