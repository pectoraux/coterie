#!/usr/bin/env bun
/**
 * Static OpenAPI spec generator.
 *
 * Writes the canonical OpenAPI 3.1 document (built by
 * `src/lib/openapi/spec.ts`) to `docs/openapi.json` so it can be:
 *
 *   - Committed to the repo for review diffing.
 *   - Hosted on a static CDN for external tooling (Postman, Stoplight).
 *   - Diffed in CI against the previous commit to catch undocumented
 *     breaking API changes.
 *
 * Usage:
 *   bun run scripts/generate-openapi.ts
 *   # or: npm run openapi:generate
 *
 * This script does NOT touch the database, the network, or the filesystem
 * (other than writing the single output file). It can be safely run in CI
 * before the build step.
 */

import { writeFileSync, mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { openApiSpec } from '../src/lib/openapi/spec'

const OUT_PATH = resolve(process.cwd(), 'docs/openapi.json')

console.log('[openapi] building spec…')
const json = JSON.stringify(openApiSpec, null, 2)
console.log(`[openapi] spec size: ${(json.length / 1024).toFixed(1)} KB`)
console.log(`[openapi] writing → ${OUT_PATH}`)

mkdirSync(dirname(OUT_PATH), { recursive: true })
writeFileSync(OUT_PATH, json, 'utf8')

console.log('[openapi] done.')
