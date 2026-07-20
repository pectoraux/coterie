import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth/session'
import { getSnapshots } from '@/lib/bi'
export const dynamic = 'force-dynamic'
export async function GET(req: Request) { try { await requireUser(); const url = new URL(req.url); const from = new Date(url.searchParams.get('from') || Date.now() - 30*86400000); const to = new Date(url.searchParams.get('to') || Date.now()); const snapshots = await getSnapshots(from, to); return NextResponse.json({ snapshots }) } catch { return NextResponse.json({ error: 'Auth required' }, { status: 401 }) } }
