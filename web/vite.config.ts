import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// 开发环境把 /api（含 SSE）代理到 Express 后端，生产由后端直接托管 dist
export default defineConfig({
  plugins: [vue()],
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3777',
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
