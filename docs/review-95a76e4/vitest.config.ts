import { defineConfig } from 'vitest/config';

// Run from the repository root. These assertions describe the desired behaviour.
export default defineConfig({
  test: {
    include: ['docs/review-95a76e4/*.probe.ts'],
    setupFiles: ['tests/setup.ts'],
    env: { TZ: 'Australia/Melbourne' },
  },
});
