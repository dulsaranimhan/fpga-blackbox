import { createClient } from '@supabase/supabase-js'

// Only PUBLIC values are used in the browser. The secret/service key is
// never part of the web app; Row Level Security protects the data.
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const configMissing = !url || !key

export const supabase = createClient(url ?? 'http://localhost', key ?? 'missing-key', {
  auth: { persistSession: true, autoRefreshToken: true },
})
