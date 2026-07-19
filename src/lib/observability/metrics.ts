/**
 * Lightweight in-memory metrics registry.
 *
 * Three metric types:
 *   - `counter(name, labels?)` — monotonically increasing counter.
 *   - `gauge(name, value, labels?)` — instantaneous value.
 *   - `histogram(name, value, labels?)` — distribution with default buckets.
 *
 * Stored in a `Map<string, MetricPoint>`. `getMetrics()` returns a
 * Prometheus-style text snapshot for a future `/metrics` endpoint.
 *
 * `metricsMiddleware` counts requests by route+method+status and tracks
 * a request-duration histogram.
 *
 * Server-only.
 */

type Labels = Record<string, string>

interface CounterPoint {
  type: 'counter'
  value: number
  labels: Labels
}

interface GaugePoint {
  type: 'gauge'
  value: number
  labels: Labels
}

interface HistogramPoint {
  type: 'histogram'
  sum: number
  count: number
  buckets: { le: number; count: number }[]
  labels: Labels
}

type MetricPoint = CounterPoint | GaugePoint | HistogramPoint

const DEFAULT_BUCKETS = [
  5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000, 60000,
]

function labelKey(labels: Labels): string {
  const keys = Object.keys(labels).sort()
  if (keys.length === 0) return ''
  return keys.map((k) => `${k}="${labels[k]}"`).join(',')
}

class MetricsRegistry {
  private counters = new Map<string, Map<string, CounterPoint>>()
  private gauges = new Map<string, Map<string, GaugePoint>>()
  private histograms = new Map<string, Map<string, HistogramPoint>>()

  counter(name: string, labels: Labels = {}): void {
    let byLabel = this.counters.get(name)
    if (!byLabel) {
      byLabel = new Map()
      this.counters.set(name, byLabel)
    }
    const key = labelKey(labels)
    const existing = byLabel.get(key)
    if (existing) {
      existing.value += 1
    } else {
      byLabel.set(key, { type: 'counter', value: 1, labels })
    }
  }

  gauge(name: string, value: number, labels: Labels = {}): void {
    let byLabel = this.gauges.get(name)
    if (!byLabel) {
      byLabel = new Map()
      this.gauges.set(name, byLabel)
    }
    byLabel.set(labelKey(labels), { type: 'gauge', value, labels })
  }

  histogram(name: string, value: number, labels: Labels = {}): void {
    let byLabel = this.histograms.get(name)
    if (!byLabel) {
      byLabel = new Map()
      this.histograms.set(name, byLabel)
    }
    const key = labelKey(labels)
    let entry = byLabel.get(key)
    if (!entry) {
      entry = {
        type: 'histogram',
        sum: 0,
        count: 0,
        buckets: DEFAULT_BUCKETS.map((le) => ({ le, count: 0 })),
        labels,
      }
      byLabel.set(key, entry)
    }
    entry.sum += value
    entry.count += 1
    for (const b of entry.buckets) {
      if (value <= b.le) b.count += 1
    }
  }

  /** Prometheus-format text snapshot. */
  getMetrics(): string {
    const lines: string[] = []

    for (const [name, byLabel] of this.counters.entries()) {
      lines.push(`# TYPE ${name} counter`)
      for (const point of byLabel.values()) {
        lines.push(`${name}${formatLabels(point.labels)} ${point.value}`)
      }
    }
    for (const [name, byLabel] of this.gauges.entries()) {
      lines.push(`# TYPE ${name} gauge`)
      for (const point of byLabel.values()) {
        lines.push(`${name}${formatLabels(point.labels)} ${point.value}`)
      }
    }
    for (const [name, byLabel] of this.histograms.entries()) {
      lines.push(`# TYPE ${name} histogram`)
      for (const point of byLabel.values()) {
        for (const b of point.buckets) {
          lines.push(
            `${name}_bucket${formatLabels({ ...point.labels, le: String(b.le) })} ${b.count}`,
          )
        }
        lines.push(
          `${name}_bucket${formatLabels({ ...point.labels, le: '+Inf' })} ${point.count}`,
        )
        lines.push(`${name}_sum${formatLabels(point.labels)} ${point.sum}`)
        lines.push(`${name}_count${formatLabels(point.labels)} ${point.count}`)
      }
    }
    return lines.join('\n') + (lines.length ? '\n' : '')
  }

  /** Test-only — wipe all metrics. */
  reset(): void {
    this.counters.clear()
    this.gauges.clear()
    this.histograms.clear()
  }

  /** Snapshot for diagnostics — returns a plain object. */
  snapshot(): Record<string, unknown> {
    return {
      counters: Array.from(this.counters.entries()).map(([name, byLabel]) => ({
        name,
        points: Array.from(byLabel.values()),
      })),
      gauges: Array.from(this.gauges.entries()).map(([name, byLabel]) => ({
        name,
        points: Array.from(byLabel.values()),
      })),
      histograms: Array.from(this.histograms.entries()).map(([name, byLabel]) => ({
        name,
        points: Array.from(byLabel.values()),
      })),
    }
  }
}

function formatLabels(labels: Labels): string {
  const keys = Object.keys(labels).sort()
  if (keys.length === 0) return ''
  return '{' + keys.map((k) => `${k}="${labels[k]}"`).join(',') + '}'
}

export const metrics = new MetricsRegistry()

// ─────────────────────────────────────────────────────────────────────────────
// metricsMiddleware — wraps a handler and records request counters + duration.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Records a request observation. Call from inside a middleware or directly
 * from a route handler. Increments `http_requests_total{method,route,status}`
 * and observes `http_request_duration_ms{method,route}`.
 */
export function recordHttpRequest(
  method: string,
  route: string,
  status: number,
  durationMs: number,
): void {
  metrics.counter('http_requests_total', { method, route, status: String(status) })
  metrics.histogram('http_request_duration_ms', durationMs, { method, route })
}

export function metricsMiddleware(): import('@/lib/api/middleware').Middleware {
  // Compose inline so the middleware signature matches the Koa-style
  // onion used elsewhere. The api/middleware types are imported lazily
  // (via the `import(...)` type expression) so this module does not pull
  // the middleware chain into consumers that only need the metrics
  // registry.
  return async (ctx, next) => {
    const started = Date.now()
    const response = await next(ctx)
    const durationMs = Date.now() - started
    const url = new URL(ctx.req.url, 'http://localhost')
    recordHttpRequest(ctx.req.method, url.pathname, response.status, durationMs)
    return response
  }
}
