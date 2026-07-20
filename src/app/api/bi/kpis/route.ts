import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth/session'
import { getKPIs } from '@/lib/bi'
export const dynamic = 'force-dynamic'
export async function GET() { try { await requireUser(); const kpis = await getKPIs(); return NextResponse.json(kpis) } catch { return NextResponse.json({ error: 'Auth required' }, { status: 401 }) } }
