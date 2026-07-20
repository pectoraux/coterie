import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth/session'
import { applyCoupon } from '@/lib/billing'
export const dynamic = 'force-dynamic'
export async function POST(req: Request) { try { const me = await requireUser(); const b = await req.json(); const result = await applyCoupon(me.id, b.code); return NextResponse.json(result) } catch (e: unknown) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }) } }
