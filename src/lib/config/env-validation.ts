/**
 * Startup environment validation.
 *
 * Called once at boot (from instrumentation.ts) to verify all required
 * environment variables are present. In production, missing required vars
 * cause a hard failure with a clear message. In development, missing vars
 * fall back to safe defaults with a console.warn.
 *
 * This prevents the app from silently starting in a broken state (e.g.,
 * PaySwap configured but no API key) and surfaces misconfiguration early.
 */

type VarSpec = {
  name: string
  required: 'always' | 'prod-only' | 'optional'
  description: string
  validate?: (value: string) => boolean
  defaultValue?: string
}

const REQUIRED_VARS: VarSpec[] = [
  {
    name: 'DATABASE_URL',
    required: 'always',
    description: 'Prisma database URL (SQLite for dev, PostgreSQL for prod)',
    validate: (v) => v.startsWith('file:') || v.startsWith('postgresql://') || v.startsWith('postgres://'),
  },
  {
    name: 'NEXTAUTH_SECRET',
    required: 'always',
    description: 'JWT signing secret. Generate with: openssl rand -hex 32',
    validate: (v) => v.length >= 32,
  },
  {
    name: 'NEXTAUTH_URL',
    required: 'always',
    description: 'The public URL of the app (e.g. https://coterie.app)',
    defaultValue: 'http://localhost:3000',
  },
  // Production-only
  {
    name: 'DEMO_ENVIRONMENT',
    required: 'prod-only',
    description: 'Must be "false" in production to disable demo accounts',
    defaultValue: 'true',
  },
  {
    name: 'PAYMENT_PROVIDER',
    required: 'prod-only',
    description: 'Payment provider (mock | payswap-mock | payswap-sandbox | payswap)',
    defaultValue: 'mock',
  },
  {
    name: 'PAYSWAP_API_KEY',
    required: 'prod-only',
    description: 'PaySwap API key (required when PAYMENT_PROVIDER=payswap)',
  },
  {
    name: 'PAYSWAP_WEBHOOK_SECRET',
    required: 'prod-only',
    description: 'PaySwap webhook signing secret (for signature verification)',
  },
  {
    name: 'STORAGE_PROVIDER',
    required: 'prod-only',
    description: 'Storage provider (local | s3 | gcs | firebase)',
    defaultValue: 'local',
  },
  // Optional but recommended
  {
    name: 'REDIS_URL',
    required: 'optional',
    description: 'Redis URL for distributed caching, rate limiting, queues',
  },
  {
    name: 'LOG_LEVEL',
    required: 'optional',
    description: 'Log level (debug | info | warn | error)',
    defaultValue: 'info',
  },
]

export interface ValidationResult {
  valid: boolean
  errors: string[]
  warnings: string[]
  missing: string[]
}

/**
 * Validate the current environment.
 * Call at startup. In production, throw if `valid === false`.
 */
export function validateEnvironment(): ValidationResult {
  const isProd = process.env.NODE_ENV === 'production'
  const errors: string[] = []
  const warnings: string[] = []
  const missing: string[] = []

  for (const spec of REQUIRED_VARS) {
    const value = process.env[spec.name]

    if (!value || value === '') {
      if (spec.defaultValue) {
        process.env[spec.name] = spec.defaultValue
        if (isProd && spec.required === 'prod-only') {
          warnings.push(`${spec.name} not set — using default "${spec.defaultValue}". ${spec.description}`)
        }
      } else if (spec.required === 'always') {
        errors.push(`Missing required env var: ${spec.name}. ${spec.description}`)
        missing.push(spec.name)
      } else if (spec.required === 'prod-only' && isProd) {
        // In production, some vars are conditionally required
        if (spec.name === 'PAYSWAP_API_KEY' && process.env.PAYMENT_PROVIDER === 'payswap') {
          errors.push(`Missing ${spec.name} (required when PAYMENT_PROVIDER=payswap). ${spec.description}`)
          missing.push(spec.name)
        } else if (spec.name === 'PAYSWAP_WEBHOOK_SECRET' && process.env.PAYMENT_PROVIDER === 'payswap') {
          errors.push(`Missing ${spec.name} (required when PAYMENT_PROVIDER=payswap). ${spec.description}`)
          missing.push(spec.name)
        } else {
          warnings.push(`${spec.name} not set. ${spec.description}`)
        }
      }
      continue
    }

    // Validate format
    if (spec.validate && !spec.validate(value)) {
      errors.push(`Invalid ${spec.name}: ${spec.description}`)
    }
  }

  // Production-specific checks
  if (isProd) {
    if (process.env.DEMO_ENVIRONMENT !== 'false') {
      errors.push('DEMO_ENVIRONMENT must be "false" in production. Demo accounts are a security risk.')
    }
    if (process.env.STORAGE_PROVIDER === 'local') {
      warnings.push('STORAGE_PROVIDER=local in production — media will be lost on redeploy. Use s3/gcs/firebase.')
    }
    if (process.env.NEXTAUTH_SECRET === 'dev-only-not-secret-please-change-in-production-coterie-0123456789abcdef') {
      errors.push('NEXTAUTH_SECRET is the dev default — MUST be changed in production.')
    }
    if (process.env.NEXTAUTH_SECRET && process.env.NEXTAUTH_SECRET.length < 32) {
      errors.push('NEXTAUTH_SECRET must be at least 32 characters.')
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    missing,
  }
}

/**
 * Validate and exit on failure (for production startup).
 * In development, just log warnings.
 */
export function validateOrExit(): void {
  const result = validateEnvironment()
  const isProd = process.env.NODE_ENV === 'production'

  for (const w of result.warnings) {
    console.warn(`[env] ⚠️  ${w}`)
  }

  if (result.errors.length > 0) {
    for (const e of result.errors) {
      console.error(`[env] ❌ ${e}`)
    }
    if (isProd) {
      console.error('\n[env] Production startup aborted due to environment errors.')
      console.error('[env] Fix the above issues and restart.\n')
      process.exit(1)
    } else {
      console.warn('[env] Running in dev mode despite errors (production would exit).')
    }
  } else {
    if (result.warnings.length === 0) {
      console.log('[env] ✓ All environment variables validated')
    } else {
      console.log(`[env] ✓ Validated with ${result.warnings.length} warning(s)`)
    }
  }
}
