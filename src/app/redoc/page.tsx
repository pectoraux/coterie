/**
 * Redoc page (CDN-hosted).
 *
 * Route: `GET /redoc`
 *
 * Loads `redoc.standalone.js` from jsdelivr and renders the canonical
 * Coterie OpenAPI 3.1 document.
 *
 * Redoc is a more documentation-friendly renderer than Swagger UI:
 *   - Three-panel layout (left nav, middle doc, right examples)
 *   - Better for read-only consumption (no Try-It-Out button)
 *   - Native OpenAPI 3.1 + JSON-Schema 2020-12 support
 *
 * For the interactive Swagger UI renderer see `/docs`.
 */

'use client'

import { useEffect, useRef } from 'react'
import { openApiSpec } from '@/lib/openapi/spec'

export const dynamic = 'force-static'
export const runtime = 'nodejs'

const SPEC_JSON = JSON.stringify(openApiSpec)

declare global {
  interface Window {
    Redoc?: {
      init: (spec: unknown, opts: Record<string, unknown>, el: HTMLElement) => unknown
    }
  }
}

export default function RedocPage() {
  const containerRef = useRef<HTMLDivElement>(null)
  const initializedRef = useRef(false)

  useEffect(() => {
    if (initializedRef.current) return
    initializedRef.current = true

    const script = document.createElement('script')
    script.src = 'https://cdn.jsdelivr.net/npm/redoc@2.1.5/bundles/redoc.standalone.js'
    script.crossOrigin = 'anonymous'
    script.async = true
    script.onload = () => {
      if (!containerRef.current || !window.Redoc) return
      window.Redoc.init(
        JSON.parse(SPEC_JSON),
        {
          scrollYOffset: 0,
          hideDownloadButton: false,
          expandResponses: '200,201',
          pathInMiddlePanel: true,
          showExtensions: true,
          untrustedDefinition: false,
        },
        containerRef.current,
      )
    }
    document.body.appendChild(script)
  }, [])

  return (
    <div
      ref={containerRef}
      style={{ minHeight: '100vh' }}
    />
  )
}
