import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
export default defineConfig({
  root: path.resolve('ui-review'),
  cacheDir: path.resolve('node_modules/.cache/buckets-ui-review'),
  plugins: [react(), { name: 'fixture-inbox', enforce: 'pre', resolveId(source, importer) { if(source==='./use-inbox' && importer?.includes('/features/notifications/')) return path.resolve('ui-review/inbox.jsx'); } }],
  resolve: { alias: [
    { find: '@/lib/offline/submit', replacement: path.resolve('ui-review/submit.js') },
    { find: '@/trpc/react', replacement: path.resolve('ui-review/api.jsx') },
    { find: 'next/link', replacement: path.resolve('ui-review/link.jsx') },
    { find: 'next/navigation', replacement: path.resolve('ui-review/navigation.js') },
    { find: 'next-auth/react', replacement: path.resolve('ui-review/auth.js') },
    { find: '@', replacement: path.resolve('src') },
  ] },
  build: { outDir: '/tmp/buckets-real-ui-review' },
});
