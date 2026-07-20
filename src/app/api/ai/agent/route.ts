import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth/session'
import { runAgent, listAgents } from '@/lib/ai/runtime'
import { registerAIAgents } from '@/lib/ai'

export const dynamic = 'force-dynamic'

// GET — list available agents
export async function GET() {
  try {
    await requireUser()
    registerAIAgents()
    return NextResponse.json({ agents: listAgents() })
  } catch {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }
}

// POST — run an agent
export async function POST(req: Request) {
  try {
    const me = await requireUser()
    registerAIAgents()

    const body = await req.json()
    const { agentName, message, metadata } = body as {
      agentName: string
      message: string
      metadata?: Record<string, unknown>
    }

    if (!agentName || !message) {
      return NextResponse.json({ error: 'agentName and message are required' }, { status: 400 })
    }

    const result = await runAgent(agentName, {
      userId: me.id,
      role: me.role,
      sessionId: `session_${Date.now()}`,
      messages: [{ role: 'user', content: message, timestamp: new Date().toISOString() }],
      metadata,
    })

    return NextResponse.json(result)
  } catch (e: unknown) {
    const err = e as Error
    if (err.message === 'Authentication required') {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    }
    return NextResponse.json({ error: err.message || 'Agent failed' }, { status: 500 })
  }
}
