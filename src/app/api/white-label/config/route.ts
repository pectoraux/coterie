import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth/session'
import { getConfig, updateConfig } from '@/lib/white-label'
export const dynamic = 'force-dynamic'
export async function GET(req: Request) { try { await requireUser(); const tenantId = req.headers.get('x-tenant-id') || 'default'; const config = await getConfig(tenantId); return NextResponse.json({ config }) } catch { return NextResponse.json({ error: 'Auth required' }, { status: 401 }) } }
export async function PUT(req: Request) { try { await requireUser(); const tenantId = req.headers.get('x-tenant-id') || 'default'; const body = await req.json(); const config = await updateConfig(tenantId, body); return NextResponse.json({ config }) } catch (e: unknown) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }) } }
