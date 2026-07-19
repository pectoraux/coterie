/**
 * Shared OpenAPI helpers — types, response factories, pagination params.
 *
 * Lives in its own module to break the circular import between
 * `spec.ts` (which calls `buildRoutes()`) and `routes.ts` (which uses
 * `responses` + `paginationParams` defined in `spec.ts`). Both files now
 * import from this module instead of from each other for the helpers.
 *
 * Server-only. No routes. No tests.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Type aliases (lightweight, hand-rolled — avoids the 1MB `openapi-types` dep).
// ─────────────────────────────────────────────────────────────────────────────

export type SchemaType = 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array' | 'null'

export interface SchemaObject {
  type?: SchemaType | SchemaType[]
  description?: string
  format?: string
  enum?: Array<string | number>
  items?: SchemaObject
  properties?: Record<string, SchemaObject>
  required?: string[]
  additionalProperties?: boolean | SchemaObject
  allOf?: Array<SchemaObject>
  oneOf?: Array<SchemaObject>
  anyOf?: Array<SchemaObject>
  $ref?: string
  example?: unknown
  default?: unknown
  minimum?: number
  maximum?: number
  minLength?: number
  maxLength?: number
  pattern?: string
  deprecated?: boolean
  const?: unknown
}

export interface ParameterObject {
  name: string
  in: 'query' | 'header' | 'path' | 'cookie'
  description?: string
  required?: boolean
  schema?: SchemaObject
  example?: unknown
  deprecated?: boolean
}

export interface ResponseObject {
  description: string
  content?: Record<string, { schema: SchemaObject; example?: unknown }>
  headers?: Record<string, { description?: string; schema: SchemaObject }>
}

export interface RequestBodyObject {
  description?: string
  required?: boolean
  content: Record<string, { schema: SchemaObject; example?: unknown }>
}

export interface OperationObject {
  tags?: string[]
  summary?: string
  description?: string
  operationId?: string
  parameters?: ParameterObject[]
  requestBody?: RequestBodyObject
  responses: Record<string, ResponseObject>
  security?: Array<Record<string, string[]>>
  deprecated?: boolean
}

export interface PathItemObject {
  get?: OperationObject
  post?: OperationObject
  patch?: OperationObject
  put?: OperationObject
  delete?: OperationObject
  head?: OperationObject
  options?: OperationObject
}

export interface SecuritySchemeObject {
  type: 'apiKey' | 'http' | 'oauth2' | 'openIdConnect' | 'mutualTLS'
  description?: string
  name?: string
  in?: 'query' | 'header' | 'cookie'
  scheme?: string
  bearerFormat?: string
}

export interface WebhookObject {
  post?: OperationObject
}

export interface InfoObject {
  title: string
  version: string
  description?: string
  contact?: { name: string; email: string; url?: string }
  license?: { name: string; url?: string }
  termsOfService?: string
}

export interface ServerObject {
  url: string
  description?: string
  variables?: Record<string, { default: string; enum?: string[]; description?: string }>
}

export interface TagObject {
  name: string
  description?: string
}

export interface OpenAPIDocument {
  openapi: '3.1.0'
  info: InfoObject
  servers: ServerObject[]
  tags: TagObject[]
  paths: Record<string, PathItemObject>
  webhooks?: Record<string, WebhookObject>
  components?: {
    schemas: Record<string, SchemaObject>
    securitySchemes: Record<string, SecuritySchemeObject>
    parameters?: Record<string, ParameterObject>
    responses?: Record<string, ResponseObject>
  }
  security?: Array<Record<string, string[]>>
}

// ─────────────────────────────────────────────────────────────────────────────
// Common response helpers (4xx / 5xx with Problem+Json)
// ─────────────────────────────────────────────────────────────────────────────

function problemResponse(status: number, title: string, description: string): ResponseObject {
  return {
    description,
    content: {
      'application/problem+json': {
        schema: { $ref: '#/components/schemas/Problem' },
        example: {
          type: 'about:blank',
          title,
          status,
          detail: 'Human-readable explanation.',
          code: 'ERROR_CODE',
          requestId: 'req_abc123',
          correlationId: 'corr_xyz789',
        },
      },
    },
  }
}

export const responses = {
  ok: (schema: SchemaObject, description = 'OK'): ResponseObject => ({
    description,
    content: { 'application/json': { schema } },
  }),
  created: (schema: SchemaObject, description = 'Created'): ResponseObject => ({
    description,
    content: { 'application/json': { schema } },
  }),
  accepted: (schema: SchemaObject, description = 'Accepted'): ResponseObject => ({
    description,
    content: { 'application/json': { schema } },
  }),
  badRequest: () => problemResponse(400, 'Bad Request', 'Validation failed or the request body was malformed.'),
  unauthorized: () => problemResponse(401, 'Unauthorized', 'Authentication is required for this endpoint.'),
  forbidden: () => problemResponse(403, 'Forbidden', 'The authenticated user lacks the role or permission for this action.'),
  notFound: () => problemResponse(404, 'Not Found', 'The requested resource does not exist.'),
  conflict: () => problemResponse(409, 'Conflict', 'The request conflicts with the current state of the resource (state machine, idempotency, or unique constraint).'),
  unprocessable: () => problemResponse(422, 'Unprocessable Entity', 'The request was well-formed but semantically invalid (e.g. insufficient funds).'),
  tooMany: () => problemResponse(429, 'Too Many Requests', 'Rate limit exceeded. Retry after the indicated number of seconds.'),
  internal: () => problemResponse(500, 'Internal Server Error', 'Unexpected server error. The request id can be used to correlate with logs.'),
}

/** Standalone problemResponse factory (exported for routes.ts). */
export function makeProblemResponse(status: number, title: string, description: string): ResponseObject {
  return problemResponse(status, title, description)
}

// ─────────────────────────────────────────────────────────────────────────────
// Common query parameters
// ─────────────────────────────────────────────────────────────────────────────

export const paginationParams: ParameterObject[] = [
  {
    name: 'limit',
    in: 'query',
    description: 'Maximum number of items to return (1-200).',
    schema: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
  },
  {
    name: 'cursor',
    in: 'query',
    description: 'Opaque cursor returned as `nextCursor` from the previous page.',
    schema: { type: 'string' },
  },
]
