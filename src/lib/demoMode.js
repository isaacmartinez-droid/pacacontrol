// Demo pública: con VITE_DEMO_MODE=true la app entra sola a una cuenta de
// demostración (en la base de pruebas) y esconde lo que no tiene sentido ahí.
// La contraseña de esa cuenta es pública a propósito: la cuenta solo tiene datos
// inventados y se reinicia cada noche.
import { isAdminPortal } from './supabaseClient'

const env = import.meta.env ?? {}

export const isDemoMode = env.VITE_DEMO_MODE === 'true' && !isAdminPortal && Boolean(env.VITE_DEMO_USERNAME && env.VITE_DEMO_PASSWORD)

export const demoCredentials = isDemoMode
  ? { username: env.VITE_DEMO_USERNAME, password: env.VITE_DEMO_PASSWORD }
  : null
