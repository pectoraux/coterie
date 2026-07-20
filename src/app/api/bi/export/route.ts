import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth/session'
import { exportData } from '@/lib/bi'
export const dynamic = 'force-dynamic'
export async function GET(req: Request) { try { await requireAdmin(); const url = new URL(req.url); const type = (url.searchParams.get('type') || 'users') as 'users'|'transactions'|'revenue'|'partnerships'; const format = (url.searchParams.get('format') || 'csv') as 'csv'|'json'; const data = await exportData(type, format); return new NextResponse(data, { headers: { 'Content-Type': format === 'csv' ? 'text/csv' : 'application/json', 'Content-Disposition': `attachment; filename=${type}-export.${format}` } }) } catch { return NextResponse.json({ error: 'Admin required' }, { status: 403 }) } }
