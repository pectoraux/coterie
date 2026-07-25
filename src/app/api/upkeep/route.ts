import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth/session'
import { getUpkeepPreference, setUpkeepFrequency } from '@/lib/domain-engine/upkeep-engine'

export const dynamic = 'force-dynamic'

// GET — get current upkeep preference
export async function GET() {
  try {
    const me = await requireUser()
    const pref = await getUpkeepPreference(me.id)
    return NextResponse.json({ preference: pref })
  } catch {
    return NextResponse.json({ error: 'Auth required' }, { status: 401 })
  }
}

// PATCH — update upkeep frequency
export async function PATCH(req: Request) {
  try {
    const me = await requireUser()
    const { frequency } = await req.json()
    if (frequency !== 'weekly' && frequency !== 'monthly') {
      return NextResponse.json({ error: 'Invalid frequency' }, { status: 400 })
    }
    const pref = await setUpkeepFrequency(me.id, frequency)
    return NextResponse.json({ preference: pref })
  } catch (e: unknown) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}
