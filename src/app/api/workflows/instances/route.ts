import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth/session'
import { getInstances } from '@/lib/workflow'
export const dynamic = 'force-dynamic'
export async function GET(req: Request) { try { await requireUser(); const url = new URL(req.url); const filter: Record<string,string> = {}; if (url.searchParams.get('status')) filter.status = url.searchParams.get('status')!; const instances = await getInstances(filter); return NextResponse.json({ instances }) } catch { return NextResponse.json({ error: 'Auth required' }, { status: 401 }) } }
