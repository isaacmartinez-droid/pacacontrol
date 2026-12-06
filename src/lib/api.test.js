import test from 'node:test'
import assert from 'node:assert/strict'
import { ApiError, createApiClient, parseMoney } from './api.js'
import { fetchMoreSales, fetchSale, fetchSales, mapApiSale } from './apiResources.js'
import { createQueryStore } from './queryStore.js'

function fakeFetch(status, payload, calls = []) {
  return async (url, init) => {
    calls.push({ url: String(url), init })
    return { ok: status >= 200 && status < 300, status, json: async () => payload }
  }
}

test('parseMoney convierte texto decimal sin concatenar', () => {
  assert.equal(parseMoney('10.50') + parseMoney('0.25'), 10.75)
  assert.equal(parseMoney(null), 0)
  assert.equal(parseMoney('abc'), 0)
})

test('getDashboard envía el token y convierte el dinero a número', async () => {
  const calls = []
  const api = createApiClient({
    baseUrl: 'https://api.example.test/',
    getAccessToken: async () => 'tok',
    fetchImpl: fakeFetch(200, { period: 'today', financials: { ordersTotal: '500.00', netResult: '-20.50', pendingDeliveries: 1 } }, calls),
  })
  const data = await api.getDashboard({ period: 'today', baleId: '' })
  assert.equal(calls[0].url, 'https://api.example.test/v1/dashboard?period=today')
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok')
  assert.equal(data.financials.ordersTotal, 500)
  assert.equal(data.financials.netResult, -20.5)
  assert.equal(data.financials.pendingDeliveries, 1)
})

test('los errores de la API llegan con código y mensaje amable', async () => {
  const api = createApiClient({ baseUrl: 'https://api.example.test', fetchImpl: fakeFetch(403, { error: { code: 'account_inactive', message: 'x' } }) })
  await assert.rejects(api.getMe(), (error) => error instanceof ApiError && error.status === 403 && error.code === 'account_inactive' && /acceso activo/.test(error.message))
})

test('sin red se informa como error de conexión', async () => {
  const api = createApiClient({ baseUrl: 'https://api.example.test', fetchImpl: async () => { throw new TypeError('Failed to fetch') } })
  await assert.rejects(api.getMe(), (error) => error.code === 'network')
})

test('sin VITE_API_URL no intenta conectar', async () => {
  const api = createApiClient({ baseUrl: '', fetchImpl: () => assert.fail('no debía llamar') })
  await assert.rejects(api.getMe(), (error) => error.code === 'not_configured')
})

test('las ventas llegan con la forma del contexto y el dinero como número', () => {
  const sale = mapApiSale({ id: 's', soldAt: '2026-09-18T04:00:00Z', total: '100.50', balance: '0.50', items: [{ unitPrice: '50.25' }], additionalPayments: [{ amount: '1.00' }] })
  assert.equal(sale.total + sale.balance, 101)
  assert.equal(sale.items[0].unitPrice, 50.25)
  assert.equal(sale.additionalPayments[0].amount, 1)
  assert.match(sale.dateLabel, /^17 /)
})

test('actualizar conserva las páginas abiertas y la siguiente página no repite ventas', async () => {
  const all = Array.from({ length: 150 }, (_, index) => ({ id: `s${index}`, soldAt: '2026-09-18T04:00:00Z' }))
  const limits = []
  const api = { get: async (path, { query }) => {
    limits.push(query.limit)
    const start = Number(query.cursor ?? 0)
    const end = start + query.limit
    return { items: all.slice(start, end), nextCursor: end < all.length ? String(end) : null }
  } }
  const refreshed = await fetchSales(api, { archived: false, count: 120 })
  assert.equal(refreshed.items.length, 120)
  assert.deepEqual(limits, [100, 20])
  const more = await fetchMoreSales(api, { archived: false }, { ...refreshed, nextCursor: '119' })
  assert.equal(more.items.length, 149)
  assert.equal(new Set(more.items.map((sale) => sale.id)).size, 149)
})

test('una venta inexistente es null, pero un fallo de red se propaga', async () => {
  assert.equal(await fetchSale({ get: async () => { throw new ApiError(404, 'not_found', '') } }, 'x'), null)
  await assert.rejects(fetchSale({ get: async () => { throw new ApiError(0, 'network', '') } }, 'x'))
})

test('la caché no duplica peticiones y recarga lo invalidado durante una carga', async () => {
  const store = createQueryStore()
  const pending = []
  const loader = () => new Promise((resolve) => pending.push(resolve))
  store.subscribe('a', () => {})
  const first = store.ensure('a', loader)
  store.ensure('a', loader)
  assert.equal(pending.length, 1)
  const refreshed = store.invalidate()
  pending[0]('viejo')
  await new Promise((resolve) => setTimeout(resolve))
  assert.equal(pending.length, 2)
  pending[1]('nuevo')
  await Promise.all([first, refreshed])
  assert.equal(store.getSnapshot('a').data, 'nuevo')
})

test('un fallo conserva los datos anteriores y permite reintentar', async () => {
  const store = createQueryStore()
  let fail = false
  store.subscribe('a', () => {})
  await store.ensure('a', async () => { if (fail) throw new Error('sin red'); return 1 })
  fail = true
  await store.invalidate()
  assert.equal(store.getSnapshot('a').data, 1)
  assert.equal(store.getSnapshot('a').error.message, 'sin red')
  fail = false
  await store.load('a')
  assert.equal(store.getSnapshot('a').error, null)
})
