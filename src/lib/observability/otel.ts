/**
 * OpenTelemetry bootstrap for the Coterie platform.
 *
 * `setupOpenTelemetry()` is called once per process at boot — from the
 * Next.js `instrumentation.ts` `register()` hook — BEFORE any request is
 * served and BEFORE the background workers start. It installs the
 * `@opentelemetry/sdk-node` `NodeSDK` with:
 *
 *   • A `Resource` identifying this service (`service.name`, `service.version`,
 *     `deployment.environment`) — so every span carries stable dimensions
 *     for filtering in Jaeger / Grafana Tempo / Datadog / New Relic.
 *   • Auto-instrumentations for the Node standard library + the libs we
 *     actually use (http, https, fs, net, dns, express, pg, ioredis, …).
 *     `getNodeAutoInstrumentations()` is "safe by default" — instrumentations
 *     whose host module isn't installed are skipped silently.
 *   • A trace exporter chosen by env:
 *       - `OTEL_EXPORTER_OTLP_ENDPOINT` → OTLP/HTTP (the modern default —
 *         speaks the OpenTelemetry Collector protocol, supported by Jaeger,
 *         Tempo, Grafana Alloy, Datadog Agent, New Relic OTel, …).
 *       - `OTEL_EXPORTER_JAEGER_URL`   → Jaeger Thrift over HTTP (legacy).
 *       - otherwise → `ConsoleSpanExporter` in dev, no-op in test/production
 *         (so a misconfigured prod box doesn't crash on missing collector).
 *
 * The convenience helpers `withSpan`, `addSpanAttribute`, `recordException`
 * are thin wrappers around `@opentelemetry/api`'s `trace` API — they exist
 * so call sites stay one-line and never need to import the OTel SDK.
 *
 * Server-only. Imports of `@opentelemetry/*` MUST NOT happen in the Edge
 * runtime — `instrumentation.ts` guards `NEXT_RUNTIME === 'nodejs'`.
 */

import {
  context,
  trace,
  SpanStatusCode,
  type Tracer,
  type Span,
  type Attributes,
} from '@opentelemetry/api'
import pkg from '../../../package.json'

// ─────────────────────────────────────────────────────────────────────────────
// Lazy SDK loader
// ─────────────────────────────────────────────────────────────────────────────
//
// The SDK packages (`@opentelemetry/sdk-node`, exporter-trace-otlp-http,
// exporter-jaeger, auto-instrumentations-node) are heavy. We import them
// lazily so a server route that imports `withSpan` (which only needs the
// `@opentelemetry/api` surface) doesn't drag the entire SDK into its
// bundle. The SDK is only loaded when `setupOpenTelemetry()` actually
// runs at boot.

let sdkStarted = false
let bootError: unknown = null
let serviceName = 'coterie'

/** Returns the configured service name (visible after `setupOpenTelemetry`). */
export function getServiceName(): string {
  return serviceName
}

/**
 * Boot the OTel SDK. Safe to call multiple times — subsequent calls are
 * no-ops (the SDK is a process-wide singleton).
 *
 * Returns `true` if the SDK actually started, `false` if it was a no-op
 * (already started, or no exporter configured in non-dev environments).
 */
export async function setupOpenTelemetry(): Promise<boolean> {
  if (sdkStarted) return true

  // Defaults — overridable by env.
  serviceName = (process.env.OTEL_SERVICE_NAME || 'coterie').trim()

  const otlpEndpoint = (process.env.OTEL_EXPORTER_OTLP_ENDPOINT || '').trim()
  const jaegerUrl = (process.env.OTEL_EXPORTER_JAEGER_URL || '').trim()
  const isDev = process.env.NODE_ENV === 'development'

  try {
    // Lazy import — keeps the route bundles light. The NodeSDK takes the
    // auto-instrumentations + exporter + resource and wires everything
    // into the global tracer/meter provider.
    //
    // The Jaeger exporter is loaded CONDITIONALLY (only when
    // `OTEL_EXPORTER_JAEGER_URL` is set) because it pulls in a Thrift
    // IDL file (`jaeger.thrift`) at construction time, which trips up
    // bundlers that don't ship the .thrift asset. Loading it lazily
    // keeps the no-exporter + OTLP paths clean.
    // Use eval() to prevent Turbopack from statically resolving these optional
    // peer dependencies. The OTel SDK packages are only needed when tracing is
    // actually configured (OTEL_EXPORTER_* env vars set). If they're not
    // installed, the catch block logs a warning and tracing is disabled.
    const dynImport = (name: string) => (new Function('m', 'return import(m)'))(name)
    const [{ NodeSDK }, { OTLPTraceExporter }, sdkTraceBase, autoInstr, semConv, resourcesMod] =
      await Promise.all([
        dynImport('@opentelemetry/sdk-node'),
        dynImport('@opentelemetry/exporter-trace-otlp-http'),
        dynImport('@opentelemetry/sdk-trace-base'),
        dynImport('@opentelemetry/auto-instrumentations-node'),
        dynImport('@opentelemetry/semantic-conventions'),
        dynImport('@opentelemetry/resources'),
      ])

    const ConsoleSpanExporter = sdkTraceBase.ConsoleSpanExporter
    const getNodeAutoInstrumentations = autoInstr.getNodeAutoInstrumentations
    const SemanticResourceAttributes = semConv.SemanticResourceAttributes

    // Resource — service identity.
    const serviceVersion = readServiceVersion()
    const deploymentEnv =
      process.env.OTEL_RESOURCE_DEPLOYMENT_ENV ||
      process.env.NODE_ENV ||
      'development'

    // Build the resource from explicit attributes (no host/cloud detection —
    // we don't want to leak EC2/GCP metadata into traces for now). The SDK
    // also has `defaultResource()` which probes the host; we deliberately
    // keep the resource explicit so deployments are reproducible.
    const baseResource = resourcesMod.resourceFromAttributes({
      [SemanticResourceAttributes.SERVICE_NAME]: serviceName,
      [SemanticResourceAttributes.SERVICE_VERSION]: serviceVersion,
      [SemanticResourceAttributes.DEPLOYMENT_ENVIRONMENT]: deploymentEnv,
    })

    // Exporter selection — precedence: OTLP > Jaeger > Console(dev) > no-op.
    // Each branch loads its exporter lazily so unrelated exporter deps
    // aren't pulled into the bundle / runtime.
    let traceExporter: unknown = null

    if (otlpEndpoint) {
      traceExporter = new OTLPTraceExporter({
        url: resolveOtlpTracesUrl(otlpEndpoint),
        headers: readOtlpHeaders(),
      })
    } else if (jaegerUrl) {
      // Lazy load — the Jaeger exporter drags in a Thrift IDL file that
      // we don't want to load unless we're actually using it. The module
      // name is built at runtime so Turbopack / Next.js' bundler does NOT
      // try to statically resolve it (the package is an optional peer dep —
      // it's only installed when the deployment actually targets a Jaeger
      // collector that speaks the legacy Thrift-over-HTTP protocol).
      const jaegerModule = '@opentelemetry' + '/exporter-jaeger'
      // Use eval to truly prevent Turbopack from resolving this optional dep
      const mod = await (new Function('m', 'return import(m)'))(jaegerModule)
      const JaegerExporter = (mod as { JaegerExporter: new (opts: { endpoint: string }) => unknown }).JaegerExporter
      traceExporter = new JaegerExporter({ endpoint: jaegerUrl })
    } else if (isDev) {
      // Dev with no exporter → pretty-print spans to the console so the
      // developer can see the trace structure while wiring things up.
      traceExporter = new ConsoleSpanExporter()
    }
    // If no exporter + not dev → no-op (spans are still recorded into the
    // SDK's in-memory span processor but never exported). This is fine for
    // test environments and misconfigured prod boxes — it does NOT crash.

    // Auto-instrumentations — `getNodeAutoInstrumentations()` enables every
    // instrumentation whose host module is installed. We could pass an
    // override map to disable noisy ones (e.g. `@opentelemetry/instrumentation-fs`),
    // but the defaults are sensible for our stack.
    const instrumentations = getNodeAutoInstrumentations({
      // The fs instrumentation is extremely noisy in dev (every read of
      // node_modules produces a span). Disable it by default — enable via
      // `OTEL_INSTRUMENT_FS=true` when debugging.
      '@opentelemetry/instrumentation-fs': {
        enabled: process.env.OTEL_INSTRUMENT_FS === 'true',
      },
    })

    const sdk = new NodeSDK({
      resource: baseResource,
      traceExporter: (traceExporter as never) ?? undefined,
      instrumentations,
    })

    sdk.start()

    // Graceful shutdown — flush buffered spans on SIGTERM / SIGINT.
    // The Next.js instrumentation hook also wires `registerShutdownHandlers`,
    // but the OTel SDK has its own shutdown that must run too. We register
    // directly on the process here so spans are flushed even when the
    // platform's own shutdown hook races with a hard exit.
    const flushAndShutdown = async () => {
      try {
        await sdk.shutdown()
      } catch {
        // swallow
      }
    }
    process.once('SIGTERM', flushAndShutdown)
    process.once('SIGINT', flushAndShutdown)

    sdkStarted = true

    // Log only after a successful start — never throws from here on.
    if (traceExporter) {
      const exporterKind = otlpEndpoint
        ? 'otlp-http'
        : jaegerUrl
          ? 'jaeger'
          : 'console'
      console.log(
        `[otel] SDK started (service=${serviceName}, version=${serviceVersion}, env=${deploymentEnv}, exporter=${exporterKind})`,
      )
    } else {
      console.log(
        `[otel] SDK started with no exporter (service=${serviceName})`,
      )
    }
    return true
  } catch (err) {
    // The SDK must NEVER bring the process down — if init fails, log and
    // continue without tracing. Subsequent `withSpan` calls still work
    // (they get a no-op tracer from the API's default provider).
    bootError = err
    console.error('[otel] failed to start SDK:', err)
    return false
  }
}

/** True after a successful `setupOpenTelemetry()`. */
export function isOtelStarted(): boolean {
  return sdkStarted
}

/** The error from the last `setupOpenTelemetry()` attempt (if any). */
export function getOtelBootError(): unknown {
  return bootError
}

// ─────────────────────────────────────────────────────────────────────────────
// Public tracing helpers (lightweight — never import the SDK)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Returns a tracer from the global provider. Falls back to a no-op tracer
 * if the SDK hasn't started — so callers can use it unconditionally.
 */
export function getTracer(name: string): Tracer {
  return trace.getTracer(name)
}

/**
 * Convenience: run `fn` inside a new span. Records any thrown error on the
 * span (status=ERROR + an `exception` event) and ends the span in all
 * cases. Optionally attaches `attrs` up-front.
 *
 * Usage:
 *   return withSpan('wallet.deposit', async () => { ... }, { userId, amount })
 */
export async function withSpan<T>(
  name: string,
  fn: () => Promise<T>,
  attrs?: Record<string, string | number | boolean>,
): Promise<T> {
  const tracer = getTracer(serviceName)
  return tracer.startActiveSpan(name, async (span: Span) => {
    if (attrs) {
      try {
        span.setAttributes(attrs as Attributes)
      } catch {
        // ignore
      }
    }
    try {
      const result = await fn()
      return result
    } catch (err) {
      recordException(err, span)
      throw err
    } finally {
      span.end()
    }
  })
}

/**
 * Attach an attribute to the currently active span. No-op when there is
 * no active span (e.g. outside a `withSpan` block or before SDK start).
 */
export function addSpanAttribute(
  key: string,
  value: string | number | boolean,
): void {
  const span = trace.getSpan(context.active())
  if (!span) return
  try {
    span.setAttribute(key, value)
  } catch {
    // ignore
  }
}

/**
 * Record an exception on the currently active span (or on an explicit
 * span when called from `withSpan`). Sets status=ERROR and emits the
 * standard `exception` event so Jaeger / Tempo / Datadog surface it.
 */
export function recordException(err: unknown, span?: Span): void {
  const target = span ?? trace.getSpan(context.active())
  if (!target) return
  try {
    const e = err instanceof Error ? err : new Error(String(err))
    target.recordException(e)
    target.setStatus({
      code: SpanStatusCode.ERROR,
      message: e.message,
    })
  } catch {
    // ignore
  }
}

/**
 * Returns the trace ID of the currently active span (or `null` when no
 * span is active). Used by `requestContext` to stamp `X-Trace-Id` on the
 * response so clients + log entries can correlate.
 */
export function getCurrentTraceId(): string | null {
  const span = trace.getSpan(context.active())
  if (!span) return null
  const ctx = span.spanContext()
  if (!ctx || !ctx.traceId) return null
  return ctx.traceId
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Reads `service.version` from `package.json` (the SDK doesn't do this
 * for us). The JSON is imported at the top of the file via
 * `resolveJsonModule` — bundlers inline it into the output, so this
 * works in the standalone build too. Returns `'0.0.0'` if the version
 * field is somehow missing.
 */
function readServiceVersion(): string {
  return (pkg as { version?: string }).version ?? '0.0.0'
}

/**
 * The OTLP/HTTP trace endpoint. Per the OTLP spec, the base endpoint
 * (e.g. `http://localhost:4318`) is suffixed with `/v1/traces` for the
 * trace exporter. If the caller already provided a fully-qualified trace
 * URL (containing `/v1/traces`), we honour it as-is.
 */
function resolveOtlpTracesUrl(endpoint: string): string {
  const trimmed = endpoint.replace(/\/$/, '')
  if (/\/v1\/traces$/.test(trimmed)) return trimmed
  return `${trimmed}/v1/traces`
}

/**
 * Parse `OTEL_EXPORTER_OTLP_HEADERS` (a comma-separated `key=value` list)
 * into a plain object. Used to attach auth headers (e.g. Datadog /
 * New Relic API keys) to the OTLP exporter.
 */
function readOtlpHeaders(): Record<string, string> {
  const raw = process.env.OTEL_EXPORTER_OTLP_HEADERS || ''
  if (!raw) return {}
  const out: Record<string, string> = {}
  for (const pair of raw.split(',')) {
    const idx = pair.indexOf('=')
    if (idx <= 0) continue
    const key = pair.slice(0, idx).trim()
    const val = pair.slice(idx + 1).trim()
    if (key) out[key] = val
  }
  return out
}
