import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    allowOnly: false,
    setupFiles: ['tests/settleImports.ts'],
    expect: { requireAssertions: true },
    include: [
      'tests/**/*.test.{ts,tsx}',
      'packages/react/src/**/*.test.{ts,tsx}',
      'apps/*/src/**/*.test.{ts,tsx}',
      'instruments/**/*.test.{ts,tsx}',
      'tools/**/*.test.{ts,tsx}',
    ],
  },
})
