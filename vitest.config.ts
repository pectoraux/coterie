import { defineConfig } from 'vitest/config'
import path from 'path'

export default defineConfig({
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
  test: {
    globals: true,
    environment: 'node',
    // Order matters: set-env.ts MUST run before setup.ts so DATABASE_URL
    // is set before @/lib/db (and thus PrismaClient) is constructed.
    setupFiles: ['./tests/set-env.ts', './tests/setup.ts'],
    globalSetup: ['./tests/global-setup.ts'],
    pool: 'forks', // isolate Prisma client per test file
    testTimeout: 30000,
    // Playwright e2e specs (e2e/*.spec.ts) are run by `npm run e2e`, not vitest.
    // Exclude them so `npm test` only runs the unit/integration suite.
    exclude: ['node_modules/**', '.next/**', 'out/**', 'build/**', 'e2e/**'],
  },
})
