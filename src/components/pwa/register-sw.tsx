'use client'

import { useEffect } from 'react'

/**
 * Registers the Coterie service worker on mount (production only).
 *
 * Behaviour:
 *  • In `development` we skip registration so HMR + turbopack stay fast and
 *    don't get cached mid-edit.
 *  • In `production` we register `/sw.js` after the window `load` event so it
 *    never competes with first-paint network traffic.
 *  • On update we ask the waiting SW to take over immediately (the user will
 *    see the new version on the next navigation).
 *
 * Errors are swallowed on purpose — a failed SW registration must never break
 * the page.
 */
export function RegisterSW() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return
    if (typeof window === 'undefined') return
    if (!('serviceWorker' in navigator)) return

    const register = () => {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then((reg) => {
          // Trigger the waiting worker to activate immediately.
          if (reg.waiting) {
            reg.waiting.postMessage('SKIP_WAITING')
          }
          reg.addEventListener('updatefound', () => {
            const installing = reg.installing
            if (!installing) return
            installing.addEventListener('statechange', () => {
              if (
                installing.state === 'installed' &&
                navigator.serviceWorker.controller
              ) {
                // A new version took over — reload once so the user sees it.
                window.location.reload()
              }
            })
          })
        })
        .catch(() => {
          /* SW registration failure is non-fatal. */
        })
    }

    if (document.readyState === 'complete') {
      register()
    } else {
      window.addEventListener('load', register, { once: true })
      return () => window.removeEventListener('load', register)
    }
  }, [])

  return null
}
