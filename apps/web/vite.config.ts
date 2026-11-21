import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const fileEnv = loadEnv(mode, process.cwd(), '');
  const apiBaseUrl = process.env.VITE_API_BASE_URL ?? fileEnv.VITE_API_BASE_URL;
  if (mode === 'production') {
    if (!apiBaseUrl) throw new Error('VITE_API_BASE_URL is required for production builds');
    try {
      new URL(apiBaseUrl);
    } catch {
      throw new Error('VITE_API_BASE_URL must be a valid URL');
    }
  }

  return {
    plugins: [react()],
    preview: {
      allowedHosts: ['pulsoadm.dashblock.fun'],
      headers: {
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'Strict-Transport-Security': 'max-age=31536000',
        'Permissions-Policy': 'camera=(), geolocation=(), microphone=(self)',
        'Content-Security-Policy': [
          "default-src 'self'",
          "script-src 'self' https://challenges.cloudflare.com",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' blob: data:",
          "font-src 'self'",
          "media-src 'self' blob:",
          "connect-src 'self' https://challenges.cloudflare.com " + (apiBaseUrl ? new URL(apiBaseUrl).origin : ''),
          "frame-src 'self' blob: https://challenges.cloudflare.com",
          "frame-ancestors 'none'",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
        ].join('; '),
      },
    },
  };
});
