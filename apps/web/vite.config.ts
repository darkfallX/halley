import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// `pnpm --filter @orbit/web dev` reloads as you edit, and asks a running server for everything else.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/v1': process.env.API ?? 'http://127.0.0.1:8787' } },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
})
