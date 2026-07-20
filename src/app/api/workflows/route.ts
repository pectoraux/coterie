import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth/session'
import { db } from '@/lib/db'
import { createWorkflow } from '@/lib/workflow'
export const dynamic = 'force-dynamic'
export async function GET() { try { await requireUser(); const workflows = await db.workflow.findMany({ include: { _count: { select: { instances: true } } } }); return NextResponse.json({ workflows }) } catch { return NextResponse.json({ error: 'Auth required' }, { status: 401 }) } }
export async function POST(req: Request) { try { await requireUser(); const b = await req.json(); const wf = await createWorkflow(b); return NextResponse.json({ workflow: wf }) } catch (e: unknown) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }) } }
