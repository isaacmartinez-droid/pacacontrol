// Prueba de integración: el código real del frontend (api.js y apiResources.js)
// contra la API en Go real. Necesita el servidor de desarrollo:
//
//   cd backend && go run ./cmd/devserver          (imprime el token)
//   API_URL=http://127.0.0.1:8080 API_TOKEN=<token> node tests/api-contract.integration.mjs
//
// No forma parte de `npm test` porque requiere el servidor encendido.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createApiClient } from '../src/lib/api.js'
import { fetchAlerts, fetchBusiness, fetchDashboard, fetchMoreSales, fetchPurchases, fetchSale, fetchSales } from '../src/lib/apiResources.js'
import { getBusinessDateKey } from '../src/utils/dashboardFinancials.js'

const { API_URL, API_TOKEN } = process.env
if (!API_URL || !API_TOKEN) {
  console.error('Define API_URL y API_TOKEN (ver el encabezado de este archivo).')
  process.exit(1)
}
const api = createApiClient({ baseUrl: API_URL, getAccessToken: async () => API_TOKEN })
const sum = (items, pick) => items.reduce((total, item) => total + pick(item), 0)
const cents = (value) => Math.round(value * 100)

test('ajustes y perfil del negocio', async () => {
  const { settings, businessProfile } = await fetchBusiness(api)
  assert.ok(['today', 'week', 'month'].includes(settings.dashboardPeriod))
  assert.ok(Array.isArray(settings.dashboardKpis))
  assert.equal(typeof businessProfile.vocabulary.purchaseSingular, 'string')
})

test('las ventas llegan con la forma y los tipos que usan las pantallas', async () => {
  const { items } = await fetchSales(api, { count: 100 })
  assert.ok(items.length > 0, 'la cuenta demo tiene ventas')
  for (const sale of items) {
    for (const key of ['total', 'balance', 'paidAmount', 'estimatedProfit']) assert.equal(typeof sale[key], 'number', `${key} debe ser número`)
    assert.equal(typeof sale.customerName, 'string')
    assert.equal(typeof sale.dateLabel, 'string')
    assert.ok(['to_prepare', 'ready', 'on_the_way', 'delivered'].includes(sale.deliveryStatus))
    assert.ok(['pending', 'partial', 'paid'].includes(sale.paymentStatus))
    assert.ok(sale.items.every((item) => typeof item.unitPrice === 'number' && typeof item.quantity === 'number'))
    assert.equal(cents(sale.balance), cents(Math.max(0, sale.total - sale.paidAmount)))
  }
  const one = await fetchSale(api, items[0].id)
  assert.equal(one.id, items[0].id)
  assert.equal(await fetchSale(api, '00000000-0000-4000-8000-000000000000'), null)
})

test('paginar de una en una da las mismas ventas que una sola página', async () => {
  const all = await fetchSales(api, { count: 100 })
  let page = await fetchSales(api, { count: 1 })
  while (page.nextCursor) page = await fetchMoreSales(api, {}, { ...page, nextCursor: page.nextCursor })
  assert.deepEqual(page.items.map((sale) => sale.id), all.items.map((sale) => sale.id))
})

test('el dashboard cuadra con las ventas que devuelve la lista', async () => {
  const dashboard = await fetchDashboard(api, { period: 'month' })
  const { items } = await fetchSales(api, { count: 100 })
  const f = dashboard.financials
  for (const value of Object.values(f)) assert.equal(typeof value, 'number')
  assert.equal(cents(f.receivables), cents(sum(items, (sale) => sale.balance)))
  const inMonth = items.filter((sale) => {
    const day = getBusinessDateKey(sale.soldAt)
    return day >= dashboard.startDate && day <= dashboard.date
  })
  assert.equal(cents(f.ordersTotal), cents(sum(inMonth, (sale) => sale.total)))
  assert.ok(dashboard.activeBale, 'hay una compra activa')
  assert.equal(typeof dashboard.activeBale.purchaseCost, 'number')
  assert.ok(dashboard.recentSales.length > 0 && dashboard.recentSales.length <= 5)
})

test('compras y alertas', async () => {
  const purchases = await fetchPurchases(api)
  assert.ok(purchases.length > 0)
  assert.ok(purchases.every((purchase) => typeof purchase.purchaseCost === 'number' && typeof purchase.code === 'string'))
  const alerts = await fetchAlerts(api, { stockLimit: 10 })
  assert.ok(Array.isArray(alerts))
  assert.ok(alerts.every((alert) => alert.id && alert.revision && alert.title))
})
