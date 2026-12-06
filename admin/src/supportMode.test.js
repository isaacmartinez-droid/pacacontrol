import assert from 'node:assert/strict'
import test from 'node:test'
import { formatRemaining, isSessionEndedError, mapSupportSession, validateSupportReason } from './supportMode.js'

test('el motivo de soporte exige entre 10 y 500 caracteres útiles', () => {
  assert.match(validateSupportReason('   corto   '), /al menos 10/)
  assert.equal(validateSupportReason('El cliente no ve su venta'), '')
  assert.match(validateSupportReason('x'.repeat(501)), /500/)
})

test('el tiempo restante se muestra en minutos y segundos sin negativos', () => {
  const now = Date.UTC(2026, 11, 1, 12)
  assert.equal(formatRemaining(new Date(now + 30 * 60000).toISOString(), now), '30:00')
  assert.equal(formatRemaining(new Date(now + 65000).toISOString(), now), '01:05')
  assert.equal(formatRemaining(new Date(now - 1000).toISOString(), now), '00:00')
})

test('reconoce el error de sesión terminada y mapea el historial', () => {
  assert.equal(isSessionEndedError({ message: 'La sesión de soporte terminó o no existe. Abre una nueva con su motivo.' }), true)
  assert.equal(isSessionEndedError({ message: 'Otro error' }), false)
  assert.deepEqual(mapSupportSession({ session_id: 's1', admin_name: null, reason: 'Motivo', started_at: 'a', expires_at: 'b', ended_at: null, is_open: true, access_count: '3' }),
    { id: 's1', adminName: 'Administrador', reason: 'Motivo', startedAt: 'a', expiresAt: 'b', endedAt: null, isOpen: true, accessCount: 3 })
})

test('las fechas de calendario no cambian de día por la zona horaria', async () => {
  const { formatSupportDay } = await import('./supportMode.js')
  assert.match(formatSupportDay('2026-12-01'), /1/)
  assert.match(formatSupportDay('2026-12-01'), /dic/)
  assert.equal(formatSupportDay(null), '—')
})
