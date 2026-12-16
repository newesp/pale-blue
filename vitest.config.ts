import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: ['mobile/**', '.worktrees/**', 'dist/**', 'node_modules/**'],
  },
});
