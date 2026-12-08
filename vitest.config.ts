import { defineConfig } from 'vitest/config'

// Only test/: without this, a run in the main checkout would also pick up .claude/worktrees/*.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts']
  }
})
