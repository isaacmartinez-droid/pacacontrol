import { getSupabaseClient } from './supabaseClient'

// Activaciones y enlaces de nueva contraseña pasan por la misma Edge Function.
// Devuelve el mensaje en español del servidor; nunca el error técnico crudo.
export async function invokeAccountAccess(body) {
  const { data, error } = await getSupabaseClient().functions.invoke('activate-account', { body })
  if (!error) return data
  let message = ''
  try {
    const payload = await error.context?.json()
    if (payload?.error) message = payload.error
  } catch { /* La respuesta no incluía JSON. */ }
  throw new Error(message || 'No pudimos comunicarnos con el servicio. Revisa tu conexión e intenta de nuevo.')
}
