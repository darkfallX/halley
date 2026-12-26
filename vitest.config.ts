import { defineConfig } from 'vitest/config'

// Several tests open their own database. On a busy or slow computer that takes longer than the usual five seconds.
export default defineConfig({
  test: { testTimeout: 30_000, hookTimeout: 60_000, exclude: ['**/node_modules/**', '.data/**', 'target/**'] },
})
