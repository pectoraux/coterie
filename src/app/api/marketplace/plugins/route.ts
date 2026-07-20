import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth/session'
import { db } from '@/lib/db'
import { submitPlugin, listPlugins } from '@/lib/marketplace'
export const dynamic = 'force-dynamic'
export async function GET(req: Request) { const url = new URL(req.url); const filter: Record<string,string> = {}; if (url.searchParams.get('category')) filter.category = url.searchParams.get('category')!; if (url.searchParams.get('status')) filter.status = url.searchParams.get('status')!; else filter.status = 'approved'; const plugins = await listPlugins(filter); return NextResponse.json({ plugins }) }
export async function POST(req: Request) { try { const me = await requireUser(); const b = await req.json(); const dev = await db.developer.findFirst({ where: { userId: me.id, status: 'approved' } }); if (!dev) return NextResponse.json({ error: 'Developer access required' }, { status: 403 }); const plugin = await submitPlugin(dev.id, b); return NextResponse.json({ plugin }) } catch (e: unknown) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }) } }
