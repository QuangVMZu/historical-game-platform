import { defineConfig } from 'vitest/config'
// Measure only the pacing and ranking reducers. HTTP and browser evidence is collected separately.
export default defineConfig({
  test: {
    include: ['tests/presentation24.test.ts'],
    coverage: {
      provider: 'v8',
      include: [
        'packages/contracts/src/pacing24.ts',
        'apps/functions/src/event24.ts',
        'apps/functions/src/defense-room-state.ts',
        'apps/functions/src/defense-room-stats.ts',
      ],
      reportOnFailure: true,
      reportsDirectory: process.env.QA_DIR + '/coverage',
      reporter: ['text', 'json-summary'],
    },
  },
})
