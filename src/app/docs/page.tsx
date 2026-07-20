/**
 * Swagger UI page (CDN-hosted).
 *
 * Route: `GET /docs`
 *
 * Loads `swagger-ui-bundle` + `swagger-ui-styles` from jsdelivr and renders
 * the canonical Coterie OpenAPI 3.1 document. The spec is inlined into the
 * HTML at build time (so the page is fully static — no extra round-trip
 * needed to fetch `/api-doc`).
 *
 * NOTE: The OpenAPI JSON is also served as a standalone endpoint at
 * `/api-doc` (see `src/app/api-doc/route.ts`). Next.js does not allow a
 * `page.tsx` and a `route.ts` to coexist in the same directory, so the
 * Swagger UI HTML page lives here at `/docs` instead of `/api-doc/page.tsx`
 * (the literal path mentioned in the task spec). The Redoc renderer lives
 * at `/redoc`.
 *
 * Why the CDN approach:
 *   - `swagger-ui-react` is a heavy dependency (~3MB unpacked) and brings
 *     React-15 era styling that fights with our Tailwind theme.
 *   - Loading via CDN avoids SSR hydration issues (Swagger UI manipulates
 *     the DOM directly, which React dislikes).
 *   - The CSP in `src/middleware.ts` allows `script-src 'self' 'unsafe-inline'
 *     'unsafe-eval'` and `style-src 'self' 'unsafe-inline'` so the CDN
 *     scripts load cleanly.
 *
 * For an alternative renderer (Redoc) see `/redoc`.
 */

'use client'

import { useEffect, useRef } from 'react'
import { openApiSpec } from '@/lib/openapi/spec'

export const dynamic = 'force-static'
export const runtime = 'nodejs'

// Stash the spec on the window at module-eval time so the inline script can
// pick it up. (This runs on the client after hydration.)
const SPEC_JSON = JSON.stringify(openApiSpec)

declare global {
  interface Window {
    SwaggerUIBundle?: (config: Record<string, unknown>) => unknown
    __COTERIE_OPENAPI__?: unknown
  }
}

export default function ApiDocPage() {
  const containerRef = useRef<HTMLDivElement>(null)
  const initializedRef = useRef(false)

  useEffect(() => {
    if (initializedRef.current) return
    initializedRef.current = true

    // Inject the stylesheet.
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = 'https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.18.2/swagger-ui.css'
    link.crossOrigin = 'anonymous'
    document.head.appendChild(link)

    // Inject the script.
    const script = document.createElement('script')
    script.src = 'https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.18.2/swagger-ui-bundle.js'
    script.crossOrigin = 'anonymous'
    script.async = true
    script.onload = () => {
      if (!containerRef.current || !window.SwaggerUIBundle) return
      window.__COTERIE_OPENAPI__ = JSON.parse(SPEC_JSON)
      window.SwaggerUIBundle({
        spec: JSON.parse(SPEC_JSON),
        dom_node: containerRef.current,
        deepLinking: true,
        presets: [window.SwaggerUIBundle.presets.apis],
        layout: 'BaseLayout',
        filter: true,
        showExtensions: true,
        showCommonExtensions: true,
      })
    }
    document.body.appendChild(script)
  }, [])

  return (
    <div
      ref={containerRef}
      id="swagger-ui"
      style={{ minHeight: '100vh' }}
    />
  )
}
