/**
 * Firebase Storage provider.
 *
 * Firebase Storage IS Google Cloud Storage under the hood — this provider
 * delegates to {@link GCSStorageProvider} using the Firebase bucket +
 * service-account credentials configured for `firebase-admin`.
 *
 * Reads:
 *  - FIREBASE_STORAGE_BUCKET (required — the Firebase Storage bucket name,
 *    typically `${projectId}.appspot.com`)
 *  - FIREBASE_PROJECT_ID     (optional — falls back to GCS_PROJECT_ID)
 *  - FIREBASE_CREDENTIALS_JSON or GOOGLE_APPLICATION_CREDENTIALS (optional —
 *    passed through to GCS as GCS_CREDENTIALS_JSON /
 *    GOOGLE_APPLICATION_CREDENTIALS).
 *
 * Server-only.
 */

import { GCSStorageProvider } from './gcs-storage'

export class FirebaseStorageProvider extends GCSStorageProvider {
  readonly name: string = 'firebase'

  constructor() {
    // Resolve env vars that GCSStorageProvider expects, sourcing them from
    // the Firebase equivalents. We set them on `process.env` BEFORE calling
    // super() so the parent's `requireEnv` calls see the resolved values.
    const bucket = process.env.FIREBASE_STORAGE_BUCKET
    const projectId =
      process.env.FIREBASE_PROJECT_ID || process.env.GCS_PROJECT_ID
    if (!bucket) {
      throw new Error(
        'FirebaseStorageProvider: missing required env var FIREBASE_STORAGE_BUCKET',
      )
    }
    if (!projectId) {
      throw new Error(
        'FirebaseStorageProvider: missing FIREBASE_PROJECT_ID (or GCS_PROJECT_ID)',
      )
    }
    process.env.GCS_BUCKET = bucket
    process.env.GCS_PROJECT_ID = projectId
    if (process.env.FIREBASE_CREDENTIALS_JSON && !process.env.GCS_CREDENTIALS_JSON) {
      process.env.GCS_CREDENTIALS_JSON = process.env.FIREBASE_CREDENTIALS_JSON
    }
    super()
  }
}
