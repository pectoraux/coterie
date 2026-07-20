import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth/session'
import { recordUsage } from '@/lib/billing'
export const dynamic = 'force-dynamic'
export async function POST(req: Request) { try { const me = await requireUser(); const b = await req.json(); await recordUsage(me.id, b.feature, b.quantity || 1); return NextResponse.json({ ok: true }) } catch { return NextResponse.json({ error: 'Auth required' }, { status: 401 }) } }
