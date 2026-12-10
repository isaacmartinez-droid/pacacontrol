// Fecha de una venta registrada después (por ejemplo, la de ayer).
// Nicaragua no cambia de horario: siempre UTC-6.
import { getBusinessDateKey } from './dashboardFinancials.js'

export const MAX_BACKDATE_DAYS = 90

export function shiftDateKey(dateKey, days) {
  const date = new Date(`${dateKey}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

export function saleDateLimits(now = new Date()) {
  const today = getBusinessDateKey(now)
  return { today, min: shiftDateKey(today, -MAX_BACKDATE_DAYS) }
}

// '' o hoy → la venta es de ahora (la base pone la hora). Otro día → mediodía de ese día.
export function soldAtForDate(dateKey, now = new Date()) {
  const { today } = saleDateLimits(now)
  if (!dateKey || dateKey === today) return null
  return `${dateKey}T12:00:00-06:00`
}

export function validateSaleDate(dateKey, now = new Date()) {
  if (!dateKey) return ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return 'Elige una fecha válida.'
  const { today, min } = saleDateLimits(now)
  if (dateKey > today) return 'La fecha de la venta no puede ser futura.'
  if (dateKey < min) return `Solo puedes registrar ventas de los últimos ${MAX_BACKDATE_DAYS} días.`
  return ''
}
