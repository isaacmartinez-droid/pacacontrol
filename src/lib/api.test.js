import test from 'node:test'
import assert from 'node:assert/strict'
import { ApiError, createApiClient, parseMoney } from './api.js'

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
