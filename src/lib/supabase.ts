import { createClient, type SupabaseClient } from '@supabase/supabase-js'

let client: SupabaseClient | null | undefined

export function getSupabase(): SupabaseClient | null {
  if (client !== undefined) return client
  const url = import.meta.env.VITE_SUPABASE_URL
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY
  client = url && key ? createClient(url, key, {
    // Stay signed in across visits: keep the session in this browser and renew it.
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  }) : null
  return client
}
