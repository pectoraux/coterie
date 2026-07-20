/**
 * Coterie — Real-Time WebSocket Gateway
 *
 * A standalone Bun service that handles real-time communication:
 * - Chat messages
 * - Payment notifications
 * - Admin alerts
 * - Live transaction updates
 * - Typing indicators
 * - Presence (online/offline)
 *
 * Architecture:
 *   Next.js (client) ←→ WebSocket Gateway ←→ Redis Pub/Sub ←→ Workers
 *
 * The gateway uses Redis Pub/Sub for multi-instance scaling:
 * - Each gateway instance subscribes to Redis channels
 * - When a worker emits an event, it publishes to Redis
 * - All gateway instances receive it and push to connected clients
 *
 * Port: 3001 (configurable via REALTIME_PORT env)
 *
 * Usage:
 *   bun run dev   (in mini-services/realtime-gateway/)
 *
 * Client connects via:
 *   io("/?XTransformPort=3001")  (through Caddy gateway)
 */

import { Server as IOServer } from 'socket.io'
import { createServer } from 'http'
import Redis from 'ioredis'

const PORT = parseInt(process.env.REALTIME_PORT || '3001')
const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379'

// ── Redis clients (one for subscribing, one for publishing) ──
const subRedis = new Redis(REDIS_URL)
const pubRedis = new Redis(REDIS_URL)

// ── HTTP server + Socket.io ──
const httpServer = createServer()
const io = new IOServer(httpServer, {
  cors: {
    origin: process.env.NEXTAUTH_URL || 'http://localhost:3000',
    methods: ['GET', 'POST'],
    credentials: true,
  },
  path: '/',
})

// ── Connection handling ──
const connectedUsers = new Map<string, Set<string>>() // userId → Set<socketId>

io.on('connection', (socket) => {
  console.log(`[ws] connected: ${socket.id}`)

  // Authenticate on connect (simplified — in production, verify JWT)
  const userId = socket.handshake.auth.userId as string | undefined
  if (!userId) {
    socket.disconnect()
    return
  }

  // Track connection
  if (!connectedUsers.has(userId)) {
    connectedUsers.set(userId, new Set())
  }
  connectedUsers.get(userId)!.add(socket.id)

  // Join user's personal room (for targeted notifications)
  socket.join(`user:${userId}`)

  // Join conversation rooms
  socket.on('join:conversation', (conversationId: string) => {
    socket.join(`conversation:${conversationId}`)
    console.log(`[ws] ${userId} joined conversation:${conversationId}`)
  })

  socket.on('leave:conversation', (conversationId: string) => {
    socket.leave(`conversation:${conversationId}`)
  })

  // Typing indicators
  socket.on('typing', (data: { conversationId: string; isTyping: boolean }) => {
    socket.to(`conversation:${data.conversationId}`).emit('typing', {
      userId,
      conversationId: data.conversationId,
      isTyping: data.isTyping,
    })
  })

  // Chat message
  socket.on('message:send', (data: { conversationId: string; message: string }) => {
    // The actual message is saved via the REST API; this just broadcasts
    socket.to(`conversation:${data.conversationId}`).emit('message:received', {
      conversationId: data.conversationId,
      senderId: userId,
      message: data.message,
      timestamp: new Date().toISOString(),
    })
  })

  // Presence
  socket.on('presence:status', (status: string) => {
    pubRedis.publish('presence', JSON.stringify({ userId, status }))
  })

  // Disconnect
  socket.on('disconnect', () => {
    console.log(`[ws] disconnected: ${socket.id}`)
    const sockets = connectedUsers.get(userId)
    if (sockets) {
      sockets.delete(socket.id)
      if (sockets.size === 0) {
        connectedUsers.delete(userId)
        pubRedis.publish('presence', JSON.stringify({ userId, status: 'offline' }))
      }
    }
  })
})

// ── Redis subscription (receive events from workers) ──
subRedis.subscribe('notifications', 'payments', 'chat', 'admin', 'presence')
subRedis.on('message', (channel, message) => {
  try {
    const event = JSON.parse(message)

    switch (channel) {
      case 'notifications':
        // Push to user's personal room
        if (event.userId) {
          io.to(`user:${event.userId}`).emit('notification', event)
        }
        break

      case 'payments':
        // Push payment updates to the user
        if (event.userId) {
          io.to(`user:${event.userId}`).emit('payment:update', event)
        }
        break

      case 'chat':
        // Push to conversation room
        if (event.conversationId) {
          io.to(`conversation:${event.conversationId}`).emit('message:received', event)
        }
        break

      case 'admin':
        // Push to all admin connections
        io.emit('admin:alert', event)
        break

      case 'presence':
        // Broadcast presence update
        io.emit('presence:update', event)
        break
    }
  } catch (e) {
    console.error('[ws] failed to parse Redis message:', e)
  }
})

// ── Health check ──
httpServer.listen(PORT, () => {
  console.log(`[ws] Coterie Real-Time Gateway running on port ${PORT}`)
  console.log(`[ws] Redis: ${REDIS_URL}`)
  console.log(`[ws] CORS origin: ${process.env.NEXTAUTH_URL || 'http://localhost:3000'}`)
})

// ── Graceful shutdown ──
process.on('SIGTERM', () => {
  console.log('[ws] shutting down...')
  io.close()
  httpServer.close()
  subRedis.disconnect()
  pubRedis.disconnect()
  process.exit(0)
})

process.on('SIGINT', () => {
  console.log('[ws] interrupt received, shutting down...')
  io.close()
  httpServer.close()
  subRedis.disconnect()
  pubRedis.disconnect()
  process.exit(0)
})
