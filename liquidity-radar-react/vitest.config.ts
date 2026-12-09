// Component / hook / service tests in jsdom (`npm run test:ui`).
//
// The engine and API unit tests stay in scripts/test-*.mjs (plain Node, no
// framework); this config only covers the React side: src/**/*.test.{ts,tsx}.
// Network and WebSockets are stubbed in src/test/setup.ts, so nothing here
// reaches Binance or any other host.
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    // The engine modules are imported by the app, not run as tests.
    exclude: ['node_modules', 'dist', 'src/engine/**'],
    globals: false,
    restoreMocks: true,
    clearMocks: true,
    testTimeout: 10_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      reportsDirectory: './coverage',
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.test.{ts,tsx}',
        'src/test/**',
        'src/engine/**',
        'src/native.ts',
        'src/features/selflearn/**',
        'src/**/*.d.ts',
      ],
      // No thresholds yet: the summary is printed, CI does not fail on it.
    },
  },
})
