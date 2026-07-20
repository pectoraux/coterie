import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth/session'
import { db } from '@/lib/db'
import { createRule } from '@/lib/automation'
export const dynamic = 'force-dynamic'
export async function GET() { try { await requireUser(); const rules = await db.automationRule.findMany({ include: { _count: { select: { executions: true } } } }); return NextResponse.json({ rules }) } catch { return NextResponse.json({ error: 'Auth required' }, { status: 401 }) } }
export async function POST(req: Request) { try { await requireUser(); const b = await req.json(); const rule = await createRule(b); return NextResponse.json({ rule }) } catch (e: unknown) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }) } }
