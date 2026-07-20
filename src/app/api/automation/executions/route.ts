import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth/session'
import { db } from '@/lib/db'
export const dynamic = 'force-dynamic'
export async function GET(req: Request) { try { await requireUser(); const url = new URL(req.url); const executions = await db.automationExecution.findMany({ where: { status: url.searchParams.get('status') || undefined }, include: { rule: true, actions: true }, orderBy: { createdAt: 'desc' }, take: 50 }); return NextResponse.json({ executions }) } catch { return NextResponse.json({ error: 'Auth required' }, { status: 401 }) } }
