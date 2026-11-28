import { defineConfig } from 'vite';
import { coopRelayPlugin } from './vite-coop-plugin';

export default defineConfig({
  plugins: [coopRelayPlugin()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
  },
  preview: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
  },
});
