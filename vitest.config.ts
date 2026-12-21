import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    setupFiles: ['./server/src/tests/setup.ts'],
  },
})
