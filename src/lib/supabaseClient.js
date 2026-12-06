import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

export const isSupabaseConfigured = Boolean(supabaseUrl && supabasePublishableKey)

// vite.admin.config.js define __CONTROLSHOP_PORTAL__ = 'admin'. La app comercial
// no lo define, por eso se comprueba con typeof.
export const isAdminPortal = typeof __CONTROLSHOP_PORTAL__ !== 'undefined' && __CONTROLSHOP_PORTAL__ === 'admin'

function adminSessionStorage() {
  if (typeof window === 'undefined') return undefined
  try {
    // Sesiones administrativas anteriores quedaban guardadas de forma
    // permanente. Se eliminan para exigir credenciales de nuevo.
    for (let index = window.localStorage.length - 1; index >= 0; index -= 1) {
      const key = window.localStorage.key(index)
      if (key?.startsWith('sb-') && key.endsWith('-auth-token')) window.localStorage.removeItem(key)
    }
    return window.sessionStorage
  } catch {
    return undefined
  }
}

// La app comercial recuerda la sesión como cualquier aplicación del teléfono.
// El portal administrativo la guarda solo en la pestaña: al cerrarla, se
// vuelven a pedir usuario y contraseña.
export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabasePublishableKey, isAdminPortal
    ? { auth: { storage: adminSessionStorage(), persistSession: true } }
    : undefined)
  : null

export function getSupabaseClient() {
  if (!supabase) {
    throw new Error(
      'Supabase no está configurado. Agrega VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY a .env.local.',
    )
  }

  return supabase
}
