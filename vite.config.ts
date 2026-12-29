import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// 本番ドメイン確定後はここ（または環境変数 VITE_SITE_URL）を1箇所変更するだけで全OGP URLが更新されます
const DEFAULT_SITE_URL = 'https://YOUR_DOMAIN.vercel.app';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const siteUrl = (env.VITE_SITE_URL || DEFAULT_SITE_URL).replace(/\/+$/, '');

  return {
    plugins: [
      react(),
      {
        name: 'inject-site-url',
        transformIndexHtml(html) {
          return html.replace(/%SITE_URL%/g, siteUrl);
        },
      },
    ],
  };
});
