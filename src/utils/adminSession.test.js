import assert from 'node:assert/strict'
import test from 'node:test'
import { clearAdminAccessDenied, hasAdminAccessDenied, isAdminSessionStale, markAdminAccessDenied } from './adminSession.js'

const THIRTY_MINUTES = 30 * 60 * 1000

test('la sesión administrativa caduca tras 30 minutos sin actividad', () => {
  const now = Date.UTC(2026, 11, 1, 12)
  assert.equal(isAdminSessionStale(now - THIRTY_MINUTES + 1, now, THIRTY_MINUTES), false)
  assert.equal(isAdminSessionStale(now - THIRTY_MINUTES, now, THIRTY_MINUTES), true)
  assert.equal(isAdminSessionStale(now - 8 * 60 * 60 * 1000, now, THIRTY_MINUTES), true)
})

test('una sesión recién iniciada sin registro de actividad no se cierra', () => {
  assert.equal(isAdminSessionStale(null, Date.now(), THIRTY_MINUTES), false)
  assert.equal(isAdminSessionStale(0, Date.now(), THIRTY_MINUTES), false)
})

test('el aviso de acceso denegado se conserva hasta limpiarlo', () => {
  const values = new Map()
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) }
  assert.equal(hasAdminAccessDenied(storage), false)
  markAdminAccessDenied(storage)
  assert.equal(hasAdminAccessDenied(storage), true)
  assert.equal(hasAdminAccessDenied(storage), true)
  clearAdminAccessDenied(storage)
  assert.equal(hasAdminAccessDenied(storage), false)
})
