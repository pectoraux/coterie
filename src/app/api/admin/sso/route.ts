import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth/session'
import { db } from '@/lib/db'
export const dynamic = 'force-dynamic'
export async function GET() { try { await requireAdmin(); const connections = await db.sSOConnection.findMany(); return NextResponse.json({ connections }) } catch { return NextResponse.json({ error: 'Admin required' }, { status: 403 }) } }
export async function POST(req: Request) { try { await requireAdmin(); const b = await req.json(); const { createSSOConnection } = await import('@/lib/auth/sso'); const conn = await createSSOConnection(b); return NextResponse.json({ connection: conn }) } catch (e: unknown) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }) } }
