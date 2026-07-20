import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth/session'
import { listConnectors, createIntegration, listIntegrations } from '@/lib/integrations'
export const dynamic = 'force-dynamic'
export async function GET() { try { await requireUser(); const tenantId = null; const [connectors, integrations] = await Promise.all([Promise.resolve(listConnectors()), listIntegrations(tenantId)]); return NextResponse.json({ connectors, integrations }) } catch { return NextResponse.json({ error: 'Auth required' }, { status: 401 }) } }
export async function POST(req: Request) { try { await requireUser(); const b = await req.json(); const integration = await createIntegration(null, b.connectorName, b.config); return NextResponse.json({ integration }) } catch (e: unknown) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }) } }
