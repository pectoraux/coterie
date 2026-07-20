import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth/session'
import { getFeatureToggles, setFeatureToggle } from '@/lib/white-label'
export const dynamic = 'force-dynamic'
export async function GET(req: Request) { try { await requireUser(); const tenantId = req.headers.get('x-tenant-id') || 'default'; const toggles = await getFeatureToggles(tenantId); return NextResponse.json({ features: toggles }) } catch { return NextResponse.json({ error: 'Auth required' }, { status: 401 }) } }
export async function PATCH(req: Request) { try { await requireUser(); const tenantId = req.headers.get('x-tenant-id') || 'default'; const b = await req.json(); await setFeatureToggle(tenantId, b.featureKey, b.enabled); return NextResponse.json({ ok: true }) } catch (e: unknown) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }) } }
