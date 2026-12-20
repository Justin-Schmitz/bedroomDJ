import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Relative asset URLs: the packaged app loads dist/index.html over file://.
  base: './',
  build: { target: 'es2022' },
  clearScreen: false,
  server: { port: 1421, strictPort: true },
  test: { include: ['tests/**/*.test.ts'] },
});
