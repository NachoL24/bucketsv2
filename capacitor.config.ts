import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.buckets.mobile',
  appName: 'Buckets',
  webDir: 'public',
  server: {
    url: 'https://buckets-staging.zaosx.com',
    cleartext: false,
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
  },
};

export default config;
