// Cliente de la API en Go (backend/). Durante la transición la sesión sigue
// viniendo de Supabase Auth: se envía su access token como Bearer.
//
// Contrato: backend/openapi/openapi.yaml. El dinero llega como texto decimal
// ("123.45") para no perder centavos; aquí se convierte a número para que la
// interfaz pueda sumar (con texto, a + b concatenaría).

const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {}
const API_URL = (env.VITE_API_URL ?? '').replace(/\/+$/, '')

export const isApiConfigured = Boolean(API_URL)

export class ApiError extends Error {
  constructor(status, code, message, { field, details } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.field = field
    this.details = details
  }
}

export function parseMoney(value) {
  if (value === null || value === undefined || value === '') return 0
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

// Convierte a número solo los campos de dinero indicados.
export function moneyFields(object, keys) {
  if (!object) return object
  const out = { ...object }
  for (const key of keys) if (key in out) out[key] = parseMoney(out[key])
  return out
}

const FRIENDLY = {
  network: 'No hay conexión con el servidor. Revisa tu señal e intenta de nuevo.',
  unauthorized: 'Tu sesión venció. Vuelve a iniciar sesión.',
  account_inactive: 'Esta cuenta no tiene acceso activo.',
}

export function createApiClient({ baseUrl: rawBaseUrl = API_URL, getAccessToken, fetchImpl = globalThis.fetch } = {}) {
  const baseUrl = (rawBaseUrl ?? '').replace(/\/+$/, '')
  async function request(method, path, { query, body, signal, idempotencyKey } = {}) {
    if (!baseUrl) throw new ApiError(0, 'not_configured', 'Falta configurar VITE_API_URL.')
    const url = new URL(baseUrl + path)
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
    }
    const headers = { Accept: 'application/json' }
    const token = getAccessToken ? await getAccessToken() : null
    if (token) headers.Authorization = `Bearer ${token}`
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey

    let response
    try {
      response = await fetchImpl(url, { method, headers, signal, body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body) })
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      throw new ApiError(0, 'network', FRIENDLY.network)
    }
    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      const code = payload?.error?.code ?? 'http_error'
      throw new ApiError(response.status, code, FRIENDLY[code] ?? payload?.error?.message ?? 'Ocurrió un error. Intenta de nuevo.', payload?.error)
    }
    return payload
  }

  return {
    get: (path, options) => request('GET', path, options),
    put: (path, body, options) => request('PUT', path, { ...options, body }),
    post: (path, body, options) => request('POST', path, { ...options, body }),

    getMe: (options) => request('GET', '/v1/me', options),

    async getDashboard({ date, period, baleId, signal } = {}) {
      const data = await request('GET', '/v1/dashboard', { query: { date, period, baleId }, signal })
      return {
        ...data,
        financials: moneyFields(data.financials, [
          'netResult', 'collected', 'receivables', 'operatingExpenses', 'monthlyExpenseReserve',
          'baleInvestment', 'inventoryValue', 'ordersTotal', 'cashCollected', 'transferCollected',
        ]),
      }
    },
  }
}

let defaultClient
// Cliente compartido de la app, con el token de la sesión de Supabase.
export async function getApi() {
  if (!defaultClient) {
    const { getSupabaseClient } = await import('./supabaseClient')
    defaultClient = createApiClient({
      getAccessToken: async () => (await getSupabaseClient().auth.getSession()).data.session?.access_token ?? null,
    })
  }
  return defaultClient
}
