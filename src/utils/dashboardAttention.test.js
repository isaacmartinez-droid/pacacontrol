import assert from 'node:assert/strict'
import test from 'node:test'
import { buildAttentionItems, daysSince, getSlowMovingBales, soldRatio } from './dashboardAttention.js'

const now = new Date('2026-12-03T16:00:00Z') // jueves 3 dic, 10:00 en Nicaragua
const terms = { purchasePluralLower: 'compras' }

test('los días desde la compra usan la fecha comercial de Nicaragua', () => {
  assert.equal(daysSince('2026-11-03', now), 30)
  assert.equal(daysSince('2026-12-03', now), 0)
  assert.equal(daysSince(null, now), 0)
})

test('el porcentaje vendido descuenta los dañados', () => {
  assert.equal(soldRatio({ receivedPieces: 100, damagedPieces: 20, soldPieces: 40 }), 0.5)
  assert.equal(soldRatio({ receivedPieces: 0, damagedPieces: 0, soldPieces: 0 }), 0)
})

test('una compra no se mueve si lleva 30 días o más y vendió menos de la mitad', () => {
  const bales = [
    { id: 'a', code: 'C-1', purchaseDate: '2026-10-01', receivedPieces: 100, damagedPieces: 0, soldPieces: 10, availablePieces: 90 },
    { id: 'b', code: 'C-2', purchaseDate: '2026-11-20', receivedPieces: 100, damagedPieces: 0, soldPieces: 5, availablePieces: 95 },
    { id: 'c', code: 'C-3', purchaseDate: '2026-10-01', receivedPieces: 100, damagedPieces: 0, soldPieces: 60, availablePieces: 40 },
    { id: 'd', code: 'C-4', purchaseDate: '2026-09-01', receivedPieces: 100, damagedPieces: 0, soldPieces: 10, availablePieces: 90, isArchived: true },
  ]
  assert.deepEqual(getSlowMovingBales(bales, now).map(({ bale, days }) => [bale.code, days]), [['C-1', 63]])
})

test('arma una fila por tipo de pendiente, sin datos inventados', () => {
  const items = buildAttentionItems({
    now, terms,
    sales: [
      { customerId: 'x', balance: 300 },
      { customerId: 'x', balance: 100 },
      { customerId: 'y', balance: 0 },
    ],
    bales: [{ id: 'a', code: 'C-1', purchaseDate: '2026-10-01', receivedPieces: 50, damagedPieces: 0, soldPieces: 5, availablePieces: 45 }],
    alerts: [
      { type: 'stock', revision: 'low', title: 'Poco inventario: Pantalones', description: '3 piezas disponibles. Revisa.', to: '/inventario?categoria=p' },
      { type: 'delivery', title: 'Revisar entrega: Ana', detail: '30 h', to: '/ventas?venta=1' },
    ],
  })
  assert.deepEqual(items.map((item) => item.id), ['debt', 'delivery', 'stock', 'slow'])
  assert.equal(items[0].title, 'Te deben C$400')
  assert.equal(items[0].detail, '1 cliente con saldo')
  assert.equal(items[1].detail, 'Ana')
  assert.equal(items[2].title, 'Poco inventario: Pantalones')
  assert.equal(items[2].to, '/inventario?categoria=p')
  assert.equal(items[3].title, 'C-1: lleva 63 días y vendió 10 %')
  assert.deepEqual(buildAttentionItems({ now, terms }), [])
})
