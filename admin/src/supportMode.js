// Reglas puras del modo soporte; las llamadas están en supportApi.js.

export const SUPPORT_REASON_MIN = 10
export const SUPPORT_REASON_MAX = 500

export const supportSections = [
  { id: 'summary', label: 'Resumen' },
  { id: 'bales', label: 'Compras' },
  { id: 'inventory', label: 'Inventario' },
  { id: 'sales', label: 'Ventas' },
  { id: 'customers', label: 'Clientes' },
  { id: 'expenses', label: 'Gastos' },
  { id: 'cash', label: 'Caja' },
  { id: 'history', label: 'Historial' },
]

export function validateSupportReason(reason) {
  const length = String(reason ?? '').trim().length
  if (length < SUPPORT_REASON_MIN) return `Escribe al menos ${SUPPORT_REASON_MIN} caracteres para explicar el motivo.`
  if (length > SUPPORT_REASON_MAX) return `El motivo no puede superar ${SUPPORT_REASON_MAX} caracteres.`
  return ''
}

export function formatRemaining(expiresAt, now = Date.now()) {
  const remaining = Math.max(0, new Date(expiresAt).getTime() - now)
  const minutes = Math.floor(remaining / 60000)
  const seconds = Math.floor((remaining % 60000) / 1000)
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function isSessionEndedError(error) {
  return /terminó o no existe/.test(error?.message ?? '')
}

export function mapSupportSession(row) {
  return {
    id: row.session_id,
    adminName: row.admin_name || 'Administrador',
    reason: row.reason,
    startedAt: row.started_at,
    expiresAt: row.expires_at,
    endedAt: row.ended_at,
    isOpen: Boolean(row.is_open),
    accessCount: Number(row.access_count || 0),
  }
}

// Fechas de calendario (YYYY-MM-DD) sin desplazamiento por zona horaria.
export function formatSupportDay(value) {
  if (!value) return '—'
  const date = new Date(String(value).slice(0, 10) + 'T00:00:00Z')
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('es-NI', { dateStyle: 'medium', timeZone: 'UTC' }).format(date)
}

export const paymentStatusLabels = { pending: 'Pendiente', partial: 'Parcial', paid: 'Pagado' }
export const deliveryStatusLabels = { to_prepare: 'Por preparar', ready: 'Listo', on_the_way: 'En camino', delivered: 'Entregado' }
