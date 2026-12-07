import { getSupabaseClient } from '../../src/lib/supabaseClient'
import { mapSupportSession } from './supportMode'

// Las lecturas del modo soporte pasan siempre por RPC que validan la sesión y
// registran la consulta. El portal nunca consulta tablas del negocio.

export async function startSupportSession(ownerId, reason) {
  const { data, error } = await getSupabaseClient().rpc('admin_start_support_session', { p_owner_id: ownerId, p_reason: reason.trim() })
  if (error) throw error
  const row = Array.isArray(data) ? data[0] : data
  return { id: row.session_id, expiresAt: row.expires_at }
}

export async function endSupportSession(sessionId) {
  const { error } = await getSupabaseClient().rpc('admin_end_support_session', { p_session_id: sessionId })
  if (error) throw error
}

export async function listSupportSessions(ownerId) {
  const { data, error } = await getSupabaseClient().rpc('admin_list_support_sessions', { p_owner_id: ownerId })
  if (error) throw error
  return (data ?? []).map(mapSupportSession)
}

export async function loadSupportSection(sessionId, section) {
  const { data, error } = await getSupabaseClient().rpc('admin_support_snapshot', { p_session_id: sessionId, p_section: section })
  if (error) throw error
  return data
}
