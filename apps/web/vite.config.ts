import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  if (mode === 'production') {
    const fileEnv = loadEnv(mode, process.cwd(), '');
    const apiBaseUrl = process.env.VITE_API_BASE_URL ?? fileEnv.VITE_API_BASE_URL;
    if (!apiBaseUrl) throw new Error('VITE_API_BASE_URL is required for production builds');
    try {
      new URL(apiBaseUrl);
    } catch {
      throw new Error('VITE_API_BASE_URL must be a valid URL');
    }
  }

  return {
    plugins: [react()],
    preview: { allowedHosts: ['pulsoadm.dashblock.fun'] },
  };
});
