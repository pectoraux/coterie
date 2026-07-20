import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth/session'
import { db } from '@/lib/db'
export const dynamic = 'force-dynamic'
export async function GET() { try { const me = await requireUser(); const invoices = await db.invoice.findMany({ where: { userId: me.id }, include: { lines: true }, orderBy: { createdAt: 'desc' } }); return NextResponse.json({ invoices }) } catch { return NextResponse.json({ error: 'Auth required' }, { status: 401 }) } }
