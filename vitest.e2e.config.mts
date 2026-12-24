import { defineConfig } from 'vitest/config';

// The real app in throwaway profiles (npm run test:e2e). Each test has its own profile and
// ports, so the files run side by side.
export default defineConfig({
  test: { globalSetup: 'tests/e2e/electron.ts', include: ['tests/e2e/**/*.e2e.ts'], maxWorkers: 3, testTimeout: 90_000, hookTimeout: 30_000 },
});
