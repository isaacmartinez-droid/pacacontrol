// Lecturas de la API en Go con la misma forma que produce PacaDataContext, para
// que las pantallas y tarjetas actuales no tengan que cambiar.
import { moneyFields } from './api.js'
import { normalizeBusinessSettings } from '../utils/businessSettings.js'
import { normalizeBusinessVocabulary } from '../utils/businessProfile.js'
import { formatShortDate } from '../utils/dates.js'

export const SALES_PAGE_SIZE = 30
const MAX_PAGE_SIZE = 100

const SALE_MONEY = ['total', 'merchandiseTotal', 'deliveryCost', 'deliveryCharge', 'estimatedMerchandiseCost', 'estimatedProfit', 'paidAmount', 'balance', 'firstPaymentAmount', 'secondPaymentAmount']
const ITEM_MONEY = ['unitPrice', 'referenceUnitCost', 'recommendedUnitPrice']
const PURCHASE_MONEY = ['purchaseCost', 'acquisitionTransport', 'otherExpenses', 'currentRevenue', 'collectedAmount', 'targetProfitAmount', 'estimatedUnitCost', 'baseRecommendedPrice']

export function mapApiSale(sale) {
  return {
    ...moneyFields(sale, SALE_MONEY),
    dateLabel: formatShortDate(sale.soldAt),
    hasDeliveryStatus: true,
    items: (sale.items ?? []).map((item) => moneyFields(item, ITEM_MONEY)),
    additionalPayments: (sale.additionalPayments ?? []).map((payment) => moneyFields(payment, ['amount'])),
  }
}

export function mapApiPurchase(purchase) {
  return purchase ? moneyFields(purchase, PURCHASE_MONEY) : null
}

export async function fetchBusiness(api) {
  const { settings, businessProfile } = await api.get('/v1/settings')
  return {
    settings: normalizeBusinessSettings(moneyFields(settings, ['defaultTargetProfitAmount', 'defaultDeliveryCost', 'defaultDeliveryCharge'])),
    businessProfile: businessProfile && { ...businessProfile, vocabulary: normalizeBusinessVocabulary(businessProfile.vocabulary) },
  }
}

export async function fetchDashboard(api, { period, baleId }) {
  const data = await api.getDashboard({ period, baleId })
  return { ...data, activeBale: mapApiPurchase(data.activeBale), recentSales: (data.recentSales ?? []).map(mapApiSale) }
}

// Recorre las páginas hasta reunir `count` ventas, para que actualizar no
// recorte una lista que ya se había ampliado.
export async function fetchSales(api, { count = SALES_PAGE_SIZE, cursor = null, ...filters }) {
  const items = []
  let nextCursor = cursor
  do {
    const page = await api.get('/v1/sales', { query: { ...filters, cursor: nextCursor, limit: Math.min(MAX_PAGE_SIZE, count - items.length) } })
    items.push(...page.items.map(mapApiSale))
    nextCursor = page.nextCursor
  } while (nextCursor && items.length < count)
  return { items, nextCursor }
}

// Añade la página siguiente. Una venta que cambió de sitio no se repite.
export async function fetchMoreSales(api, filters, current) {
  if (!current?.nextCursor) return current
  const page = await fetchSales(api, { ...filters, cursor: current.nextCursor })
  const known = new Set(current.items.map((sale) => sale.id))
  return { items: [...current.items, ...page.items.filter((sale) => !known.has(sale.id))], nextCursor: page.nextCursor }
}

// null significa que la venta no existe o no es de este negocio.
export async function fetchSale(api, id) {
  try {
    return mapApiSale(await api.get(`/v1/sales/${encodeURIComponent(id)}`))
  } catch (error) {
    if (error.status === 404 || error.status === 400) return null
    throw error
  }
}

// Lo mínimo de cada compra para los selectores, de la más reciente a la más
// antigua, como en el resto de la app.
export async function fetchPurchaseOptions(api) {
  const { items } = await api.get('/v1/purchases/options')
  return items.map((item) => moneyFields(item, ['investment'])).sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate))
}

// Todas las compras con sus importes.
export async function fetchPurchases(api) {
  const items = []
  let cursor = null
  do {
    const page = await api.get('/v1/purchases', { query: { cursor, limit: MAX_PAGE_SIZE } })
    items.push(...page.items.map(mapApiPurchase))
    cursor = page.nextCursor
  } while (cursor)
  return items
}

const INVENTORY_MONEY = ['customRecommendedPrice', 'targetProfitAmount', 'estimatedUnitCost', 'baseRecommendedPrice', 'recommendedUnitPrice']

export async function fetchInventory(api) {
  const { categories, baleInventory } = await api.get('/v1/inventory')
  return {
    categories: categories.map((category) => ({ ...category, prices: moneyFields(category.prices, ['economic', 'standard', 'premium']) })),
    baleInventory: baleInventory.map((item) => moneyFields(item, INVENTORY_MONEY)),
  }
}

// Todos los clientes: alimentan el selector de la venta.
export async function fetchAllCustomers(api) {
  const items = []
  let cursor = null
  do {
    const page = await api.get('/v1/customers', { query: { cursor, limit: MAX_PAGE_SIZE } })
    items.push(...page.items.map((customer) => moneyFields(customer, ['totalSpent', 'balance'])))
    cursor = page.nextCursor
  } while (cursor)
  return items
}

// ---- Escrituras ----
// Una petición guarda su clave y el cuerpo ya serializado: cada reintento debe
// enviar exactamente los mismos bytes.
const WRITE_TIMEOUT_MS = 20000

export function buildSaleRequest(order) {
  const hasDelivery = order.fulfillmentMethod === 'delivery'
  return {
    path: '/v1/sales',
    key: crypto.randomUUID(),
    body: JSON.stringify({
      items: order.items.map((item) => ({
        categoryId: item.categoryId,
        baleInventoryId: item.baleInventoryId,
        priceLines: item.priceLines.map((line) => ({ quantity: line.quantity, unitPrice: String(line.unitPrice) })),
      })),
      ...(order.customerId === 'new' ? { newCustomer: { name: order.newCustomer.name.trim(), phone: order.newCustomer.phone.trim() } }
        : order.customerId !== 'walk-in' ? { customerId: order.customerId } : {}),
      fulfillmentMethod: order.fulfillmentMethod,
      ...(hasDelivery ? { deliveryCost: String(order.deliveryCost), deliveryCharge: String(order.deliveryCharge) } : {}),
      paymentStatus: order.paymentStatus,
      paymentMethod: order.paymentMethod,
      ...(order.paymentStatus === 'partial' ? { paidAmount: String(order.paidAmount) } : {}),
    }),
  }
}

export function sendWrite(api, { path, key, body }) {
  return api.post(path, body, { idempotencyKey: key, signal: AbortSignal.timeout(WRITE_TIMEOUT_MS) })
}

// true solo si el servidor evaluó la petición y no guardó nada. Sin respuesta,
// con un fallo interno o con la sesión vencida, un intento anterior de la misma
// clave pudo haberse guardado.
export function isRejectedWrite(error) {
  return [400, 404, 409, 422].includes(error?.status) && !['request_in_progress', 'idempotency_key_reused'].includes(error.code)
}

export async function fetchAlerts(api, settings) {
  return (await api.get('/v1/alerts', { query: settings })).items
}
