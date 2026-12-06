import '@/lib/zod-config'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router-dom'
import { Providers } from '@/app/providers'
import { router } from '@/app/router'
import { isSupabaseConfigured } from '@/lib/supabase'
import './index.css'

function MissingConfig() {
  return (
    <div className="flex min-h-dvh items-center justify-center p-6">
      <div className="max-w-md space-y-2 rounded-xl border bg-card p-6 text-sm">
        <h1 className="text-lg font-semibold">Configuração ausente</h1>
        <p>Defina <code>VITE_SUPABASE_URL</code> e <code>VITE_SUPABASE_ANON_KEY</code> no arquivo <code>.env</code> (veja <code>.env.example</code>).</p>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isSupabaseConfigured ? (
      <Providers>
        <RouterProvider router={router} />
      </Providers>
    ) : (
      <MissingConfig />
    )}
  </StrictMode>,
)
