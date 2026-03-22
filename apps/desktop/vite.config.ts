import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8')) as { version: string };

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  define: {
    __RELAYDESK_APP_VERSION__: JSON.stringify(pkg.version)
  },
  server: {
    port: 1420,
    strictPort: true
  }
});
