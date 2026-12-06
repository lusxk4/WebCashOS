/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'
import { securityHeaders } from './deploy/security-headers.mjs'

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env }
  const supabaseOrigin = env.VITE_SUPABASE_URL ? new URL(env.VITE_SUPABASE_URL).origin : undefined
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    server: { port: 5173, host: 'localhost' },
    // O build de produção é servido localmente com os mesmos cabeçalhos de segurança do deploy
    // (o servidor de desenvolvimento injeta scripts inline e por isso não usa a CSP).
    preview: { headers: securityHeaders(supabaseOrigin) },
    build: {
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/recharts') || id.includes('node_modules/d3-')) return 'charts'
            if (id.includes('node_modules/@supabase')) return 'supabase'
            if (id.includes('node_modules/@radix-ui')) return 'radix'
            if (/node_modules\/(react|react-dom|scheduler|react-router|react-router-dom)\//.test(id)) return 'react'
            if (/node_modules\/(zod|react-hook-form|@hookform)\//.test(id)) return 'forms'
            if (/node_modules\/(@tanstack|date-fns|@date-fns)\//.test(id)) return 'data'
            return undefined
          },
        },
      },
    },
    test: {
      globals: true,
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}', 'supabase/functions/**/*.test.ts', 'deploy/**/*.test.ts'],
      css: false,
      // Edge Functions importam pacotes com o especificador "npm:" do Deno.
      alias: { 'npm:fflate@0.8.2': 'fflate', 'npm:pdf-lib@1.17.1': 'pdf-lib' },
    },
  }
})
