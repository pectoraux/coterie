/**
 * OpenAPI JSON endpoint.
 *
 * Route: `GET /api-doc`
 *
 * Returns the canonical OpenAPI 3.1 document as JSON. Consumed by:
 *   - `/api-doc/page.tsx` (Swagger UI, CDN)
 *   - `/redoc/page.tsx` (Redoc, CDN)
 *   - external tooling (Postman, Stoplight Studio, etc.)
 *
 * The document is built once on first import and cached for the lifetime of
 * the Node.js process — see `src/lib/openapi/spec.ts:openApiSpec`.
 */

import { NextResponse } from 'next/server'
import { openApiSpec } from '@/lib/openapi/spec'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  return NextResponse.json(openApiSpec, {
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
