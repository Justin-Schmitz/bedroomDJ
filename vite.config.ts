import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Relative asset URLs: the packaged app loads dist/index.html over file://.
  base: './',
  build: { target: 'es2022' },
  clearScreen: false,
  server: { port: 1421, strictPort: true },
});
