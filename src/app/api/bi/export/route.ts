import { NextResponse } from 'next/server'
import { requirePermission, AuthError } from '@/lib/auth/session'
import { exportData } from '@/lib/bi'
export const dynamic = 'force-dynamic'
export async function GET(req: Request) {
  try {
    await requirePermission('admin.audit.view')
    const url = new URL(req.url)
    const type = (url.searchParams.get('type') || 'users') as 'users'|'transactions'|'revenue'|'partnerships'
    const format = (url.searchParams.get('format') || 'csv') as 'csv'|'json'
    const data = await exportData(type, format)
    return new NextResponse(data, { headers: { 'Content-Type': format === 'csv' ? 'text/csv' : 'application/json', 'Content-Disposition': `attachment; filename=${type}-export.${format}` } })
  } catch (e) {
    const status = e instanceof AuthError ? e.statusCode : 500
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Admin required' }, { status })
  }
}
