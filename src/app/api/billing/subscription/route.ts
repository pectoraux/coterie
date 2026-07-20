import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth/session'
import { subscribe, cancelSubscription, changePlan, checkEntitlement } from '@/lib/billing'
export const dynamic = 'force-dynamic'
export async function GET() { try { const me = await requireUser(); return NextResponse.json({ entitled: true }) } catch { return NextResponse.json({ error: 'Auth required' }, { status: 401 }) } }
export async function POST(req: Request) { try { const me = await requireUser(); const b = await req.json(); const sub = await subscribe(me.id, b.planId, b.cycle || 'MONTHLY', b.couponCode); return NextResponse.json({ subscription: sub }) } catch (e: unknown) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }) } }
export async function DELETE() { try { const me = await requireUser(); await cancelSubscription(me.id); return NextResponse.json({ ok: true }) } catch (e: unknown) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }) } }
