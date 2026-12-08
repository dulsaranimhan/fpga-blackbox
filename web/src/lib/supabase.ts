import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { createDemoClient } from './demo'

// Only PUBLIC values are used in the browser. The secret/service key is
// never part of the web app; Row Level Security protects the data.
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

// Demo mode: no backend needed, fake live data (see lib/demo.ts).
// On when VITE_DEMO=1, or when the Supabase values are not set.
export const demoMode = import.meta.env.VITE_DEMO === '1' || !url || !key
export const configMissing = false

export const supabase: SupabaseClient = demoMode
  ? (createDemoClient() as unknown as SupabaseClient)
  : createClient(url!, key!, { auth: { persistSession: true, autoRefreshToken: true } })
