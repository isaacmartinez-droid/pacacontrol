import test from 'node:test'
import assert from 'node:assert/strict'
import { saleDateLimits, shiftDateKey, soldAtForDate, validateSaleDate } from './saleDate.js'

// 03:00 UTC del 9 de diciembre es todavía 8 de diciembre en Managua.
const now = new Date('2026-12-09T03:00:00Z')

test('límites en hora de Managua', () => {
  assert.deepEqual(saleDateLimits(now), { today: '2026-12-08', min: '2026-09-09' })
  assert.equal(shiftDateKey('2026-03-01', -1), '2026-02-28')
})

test('hoy o vacío no manda fecha; otro día manda mediodía de Managua', () => {
  assert.equal(soldAtForDate('', now), null)
  assert.equal(soldAtForDate('2026-12-08', now), null)
  assert.equal(soldAtForDate('2026-12-07', now), '2026-12-07T12:00:00-06:00')
  assert.equal(new Date(soldAtForDate('2026-12-07', now)).toISOString(), '2026-12-07T18:00:00.000Z')
})

test('valida futura, demasiado vieja y formato', () => {
  assert.equal(validateSaleDate('', now), '')
  assert.equal(validateSaleDate('2026-12-08', now), '')
  assert.equal(validateSaleDate('2026-09-09', now), '')
  assert.match(validateSaleDate('2026-12-09', now), /futura/)
  assert.match(validateSaleDate('2026-09-08', now), /90 días/)
  assert.match(validateSaleDate('8/12/2026', now), /válida/)
})
