import {defineConfig} from 'vite';
import path from 'node:path';
export default defineConfig({root:path.resolve('prototype-summary'),cacheDir:path.resolve('node_modules/.cache/buckets-prototype')});
