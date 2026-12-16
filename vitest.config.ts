import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const stub = (file: string): string =>
  fileURLToPath(new URL(`./tests/stubs/${file}`, import.meta.url))

// Extension UI imports host bridges (`momai:sdk`, `momai:events`,
// `momai:image-viewer`) that only exist inside the MomAI renderer bundle;
// tests resolve them to stubs.
export default defineConfig({
  test: {
    setupFiles: ['./tests/setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['worker-utils.ts', 'presence-privacy.ts'],
      reporter: ['text'],
      thresholds: {
        lines: 85,
        functions: 90,
        branches: 70,
        statements: 85
      }
    }
  },
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      react: fileURLToPath(new URL('./node_modules/react', import.meta.url)),
      'react-dom': fileURLToPath(new URL('./node_modules/react-dom', import.meta.url)),
      'momai:sdk': stub('momai-sdk.ts'),
      'momai:events': stub('momai-events.ts'),
      'momai:image-viewer': stub('momai-image-viewer.tsx')
    }
  }
})
