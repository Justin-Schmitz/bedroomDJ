import { defineConfig } from 'vitest/config';

// The real app in throwaway profiles. Each test has its own profile and ports, so the files run
// side by side. BDJ_PACKED=1: the one long test that needs everything the app ships (engine,
// downloader, FFmpeg) instead; it has the engine's port to itself.
const packed = !!process.env.BDJ_PACKED;
export default defineConfig({
  test: {
    globalSetup: 'tests/e2e/electron.ts',
    include: [packed ? 'tests/packed/**/*.e2e.ts' : 'tests/e2e/**/*.e2e.ts'],
    maxWorkers: 3, testTimeout: packed ? 900_000 : 90_000, hookTimeout: 60_000,
  },
});
