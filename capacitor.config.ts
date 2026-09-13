import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.buckets.mobile',
  appName: 'Buckets',
  webDir: 'dist/mobile-shell',
  android: {
    allowMixedContent: false,
  },
};

export default config;
