// Una sesión administrativa sin registro de actividad se considera nueva:
// ocurre justo después de iniciar sesión en la pestaña.
export function isAdminSessionStale(lastActivity, now, timeoutMs) {
  if (!Number.isFinite(lastActivity) || lastActivity <= 0) return false
  return now - lastActivity >= timeoutMs
}

const DENIED_KEY = 'controlshop:admin:denied'

export function markAdminAccessDenied(storage = globalThis.sessionStorage) {
  try { storage?.setItem(DENIED_KEY, '1') } catch { /* sin almacenamiento */ }
}

export function hasAdminAccessDenied(storage = globalThis.sessionStorage) {
  try { return storage?.getItem(DENIED_KEY) === '1' } catch { return false }
}

export function clearAdminAccessDenied(storage = globalThis.sessionStorage) {
  try { storage?.removeItem(DENIED_KEY) } catch { /* sin almacenamiento */ }
}
