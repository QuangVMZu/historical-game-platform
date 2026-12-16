import { defineConfig } from 'vitest/config'
export default defineConfig({
  test: {
    maxWorkers: 2,
    testTimeout: 30000,
    include: ['tests/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      reportOnFailure: true,
      include: ['apps/*/src/**/*.{ts,tsx}', 'packages/*/src/**/*.{ts,tsx}'],
      reporter: ['text', 'json-summary', 'json', 'html'],
      reportsDirectory: 'coverage-tmp',
      thresholds: {
        'packages/game-rules/src/**': { statements: 95, lines: 95, functions: 95, branches: 95 },
        statements: 90,
        lines: 90,
        functions: 90,
        branches: 85,
        '**/policy.ts': { statements: 95, lines: 95, functions: 95, branches: 95 },
      },
    },
  },
})
