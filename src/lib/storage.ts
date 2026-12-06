import { supabase } from './supabase'

export const LOGO_BUCKET = 'company-logos'

export function publicLogoUrl(path: string | null | undefined): string | null {
  if (!path) return null
  return supabase.storage.from(LOGO_BUCKET).getPublicUrl(path).data.publicUrl
}
