// Lecturas de la API en Go con la misma forma que produce PacaDataContext, para
// que las pantallas y tarjetas actuales no tengan que cambiar.
import { moneyFields } from './api.js'
import { normalizeBusinessSettings } from '../utils/businessSettings.js'
import { normalizeBusinessVocabulary } from '../utils/businessProfile.js'
import { formatShortDate } from '../utils/dates.js'

export const PAGE_SIZE = 30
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

// Recorre las páginas hasta reunir `count` registros, para que actualizar no
// recorte una lista que ya se había ampliado.
async function fetchList(api, path, mapItem, { count = PAGE_SIZE, cursor = null, ...filters }) {
  const items = []
  let nextCursor = cursor
  let page
  do {
    page = await api.get(path, { query: { ...filters, cursor: nextCursor, limit: Math.min(MAX_PAGE_SIZE, count - items.length) } })
    items.push(...page.items.map(mapItem))
    nextCursor = page.nextCursor
  } while (nextCursor && items.length < count)
  return { ...page, items, nextCursor }
}

// Añade la página siguiente. Un registro que cambió de sitio no se repite.
export async function fetchMore(fetcher, api, filters, current) {
  if (!current?.nextCursor) return current
  const page = await fetcher(api, { ...filters, cursor: current.nextCursor })
  const known = new Set(current.items.map((item) => item.id))
  return { ...page, items: [...current.items, ...page.items.filter((item) => !known.has(item.id))] }
}

export const fetchSales = (api, options) => fetchList(api, '/v1/sales', mapApiSale, options)
export const fetchMoreSales = (api, filters, current) => fetchMore(fetchSales, api, filters, current)

const mapApiCustomer = (customer) => ({
  ...moneyFields(customer, ['totalSpent', 'balance']),
  ...(customer.totals ? { totals: moneyFields(customer.totals, ['purchased', 'paid', 'balance', 'profit']) } : {}),
})
export const fetchCustomers = (api, options) => fetchList(api, '/v1/customers', mapApiCustomer, options)
export const customerBody = ({ name, phone, isPriority }) => ({ name: name.trim(), phone: phone.trim(), isPriority: Boolean(isPriority) })

const mapApiExpense = (expense) => ({ ...moneyFields(expense, ['amount']), dateLabel: formatShortDate(expense.expenseDate) })
export const fetchExpenses = (api, options) => fetchList(api, '/v1/expenses', mapApiExpense, options)

export async function fetchExpenseSummary(api, { month }) {
  const summary = await api.get('/v1/expenses/summary', { query: { month } })
  return {
    ...moneyFields(summary, ['spent', 'reserve', 'reserveRemaining', 'salesProfit', 'netResult']),
    monthlyExpenses: summary.monthlyExpenses.map((item) => moneyFields(item, ['monthlyAmount'])),
  }
}

// null significa que no existe o no es de este negocio.
async function fetchOne(api, path, id, mapItem) {
  try {
    return mapItem(await api.get(`${path}/${encodeURIComponent(id)}`))
  } catch (error) {
    if (error.status === 404 || error.status === 400) return null
    throw error
  }
}

export const fetchSale = (api, id) => fetchOne(api, '/v1/sales', id, mapApiSale)
const FINANCIALS_MONEY = ['investment', 'operatingExpenses', 'revenue', 'collected', 'pending', 'target', 'investmentRemaining', 'targetRemaining', 'cashResult', 'result', 'projectedProfit', 'requiredAveragePrice']
export const fetchPurchase = (api, id) => fetchOne(api, '/v1/purchases', id, (purchase) => ({
  ...mapApiPurchase(purchase),
  financials: moneyFields(purchase.financials, FINANCIALS_MONEY),
  inventory: purchase.inventory.map(mapApiInventory),
  otherExpenseItems: purchase.otherExpenseItems.map((item) => moneyFields(item, ['amount'])),
}))
export const fetchCustomer = (api, id) => fetchOne(api, '/v1/customers', id, mapApiCustomer)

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
const mapApiInventory = (item) => moneyFields(item, INVENTORY_MONEY)

export async function fetchInventory(api) {
  const { categories, baleInventory } = await api.get('/v1/inventory')
  return {
    categories: categories.map((category) => ({ ...category, prices: moneyFields(category.prices, ['economic', 'standard', 'premium']) })),
    baleInventory: baleInventory.map(mapApiInventory),
  }
}

// ---- Escrituras ----
// Una petición guarda su clave y el cuerpo ya serializado: cada reintento debe
// enviar exactamente los mismos bytes.
const WRITE_TIMEOUT_MS = 20000

// Artículos, cliente y entrega: lo común entre registrar y corregir un pedido.
export function saleOrderBody(order) {
  const hasDelivery = order.fulfillmentMethod === 'delivery'
  return {
    items: order.items.map((item) => ({
      categoryId: item.categoryId,
      baleInventoryId: item.baleInventoryId,
      priceLines: item.priceLines.map((line) => ({ quantity: line.quantity, unitPrice: String(line.unitPrice) })),
    })),
    ...(order.customerId === 'new' ? { newCustomer: { name: order.newCustomer.name.trim(), phone: order.newCustomer.phone.trim() } }
      : order.customerId !== 'walk-in' ? { customerId: order.customerId } : {}),
    fulfillmentMethod: order.fulfillmentMethod,
    ...(hasDelivery ? { deliveryCost: String(order.deliveryCost), deliveryCharge: String(order.deliveryCharge) } : {}),
  }
}

export function buildSaleRequest(order) {
  return {
    path: '/v1/sales',
    key: crypto.randomUUID(),
    body: JSON.stringify({
      ...saleOrderBody(order),
      paymentStatus: order.paymentStatus,
      paymentMethod: order.paymentMethod,
      ...(order.paymentStatus === 'partial' ? { paidAmount: String(order.paidAmount) } : {}),
    }),
  }
}

const customPrice = ({ priceLevel, customRecommendedPrice }) => priceLevel === 'custom' ? { customRecommendedPrice: String(customRecommendedPrice) } : {}
const otherExpenses = (items) => items.map(({ concept, amount }) => ({ concept, amount: String(amount) }))

export function buildPurchaseRequest(values) {
  return {
    path: '/v1/purchases',
    key: crypto.randomUUID(),
    body: JSON.stringify({
      purchaseDate: values.purchaseDate,
      purchaseCost: String(values.purchaseCost),
      transportCost: String(values.transportCost),
      targetProfitAmount: String(values.targetProfitAmount),
      otherExpenseItems: otherExpenses(values.otherExpenseItems),
      categoryEntries: values.categoryEntries.map((entry) => ({
        name: entry.name,
        quantity: entry.quantity,
        damagedPieces: entry.damagedPieces,
        ...(entry.damagedPieces > 0 ? { damageReason: entry.damageReason } : {}),
        priceLevel: entry.priceLevel,
        ...customPrice(entry),
      })),
    }),
  }
}

// otherExpenseItems nulo conserva el total guardado sin desglose.
export function purchaseUpdateBody(values) {
  return {
    purchaseDate: values.purchaseDate,
    purchaseCost: String(values.purchaseCost),
    transportCost: String(values.transportCost),
    targetProfitAmount: String(values.targetProfitAmount),
    notes: values.notes,
    otherExpenseItems: values.otherExpenseItems && otherExpenses(values.otherExpenseItems),
    inventoryLines: values.inventoryLines.map((line) => ({ id: line.id, receivedPieces: line.receivedPieces, priceLevel: line.priceLevel, ...customPrice(line) })),
  }
}

export function expenseBody({ concept, amount, expenseDate, category, paymentMethod, baleId, notes }) {
  return { concept: concept.trim(), amount: String(amount), expenseDate, category, paymentMethod: paymentMethod ?? 'unknown', baleId: baleId || null, notes: notes?.trim() ?? '' }
}

export function sendWrite(api, { method = 'POST', path, key, body }) {
  return (method === 'PUT' ? api.put : api.post)(path, body, { idempotencyKey: key, signal: AbortSignal.timeout(WRITE_TIMEOUT_MS) })
}

// true solo si el servidor evaluó la petición y no guardó nada. Sin respuesta,
// con un fallo interno o con la sesión vencida, un intento anterior de la misma
// clave pudo haberse guardado.
export function isRejectedWrite(error) {
  return [400, 404, 409, 422].includes(error?.status) && !['request_in_progress', 'idempotency_key_reused'].includes(error.code)
}

// ---- Registros y reportes ----

export const fetchDamagedProducts = (api, options) => fetchList(api, '/v1/damaged-products', (item) => item, options)

// El historial conserva los nombres de la base, que son los que usa la pantalla.
export const fetchHistory = (api, options) => fetchList(api, '/v1/history', (row) => ({
  id: row.id, action: row.action, description: row.description, entity_type: row.entityType, entity_id: row.entityId,
  before_state: row.beforeState, after_state: row.afterState, created_at: row.createdAt,
}), options)

export const fetchCashReconciliations = (api, options) => fetchList(api, '/v1/cash-reconciliations', (row) => moneyFields(row, ['expectedAmount', 'countedAmount', 'difference']), options)

export async function fetchCashPreview(api, { startDate, endDate }) {
  return moneyFields(await api.get('/v1/cash-reconciliations/preview', { query: { startDate, endDate } }), ['collected', 'cashExpenses'])
}

const DAILY_MONEY = ['salesTotal', 'cashTotal', 'transferTotal', 'cardTotal', 'otherTotal', 'estimatedCost', 'estimatedProfit', 'expensesTotal', 'netResult', 'ordersTotal', 'deliveryCostTotal', 'deliveryChargeTotal', 'pendingReceivables']
export async function fetchDailySummaries(api) {
  return (await api.get('/v1/daily-summaries', { query: { limit: 1 } })).items.map((row) => moneyFields(row, DAILY_MONEY))
}

export async function fetchLatestPurchase(api) {
  return mapApiPurchase((await api.get('/v1/purchases', { query: { limit: 1 } })).items[0] ?? null)
}

// ---- Configuración ----

export async function fetchBusinessTemplates(api) {
  return (await api.get('/v1/business-templates')).items.map((template) => ({ ...template, vocabulary: normalizeBusinessVocabulary(template.vocabulary) }))
}

export function settingsBody(settings) {
  const normalized = normalizeBusinessSettings(settings)
  return {
    ...normalized,
    defaultTargetProfitAmount: String(normalized.defaultTargetProfitAmount),
    defaultDeliveryCost: String(normalized.defaultDeliveryCost),
    defaultDeliveryCharge: String(normalized.defaultDeliveryCharge),
  }
}

// La cuenta con los nombres de la tabla profiles, que usa AuthContext.
const mapApiAccount = (me) => ({
  id: me.id, display_name: me.displayName, access_status: me.accessStatus, service_plan: me.servicePlan, account_role: me.accountRole,
  legal_terms_version: me.legalTermsVersion, terms_accepted_at: me.termsAcceptedAt,
  privacy_version: me.privacyVersion, privacy_accepted_at: me.privacyAcceptedAt,
})

export async function fetchAccount(api) {
  return mapApiAccount(await api.getMe())
}

export async function acceptLegal(api, { termsVersion, privacyVersion }) {
  return mapApiAccount(await api.post('/v1/me/legal-acceptance', { termsVersion, privacyVersion }))
}

export async function fetchAlerts(api, settings) {
  return (await api.get('/v1/alerts', { query: settings })).items
}

// Todas las páginas de una lista con sus filtros (para las descargas).
export async function fetchAllItems(fetcher, filters = {}) {
  const { getApi } = await import('./api.js')
  const page = await fetcher(await getApi(), { ...filters, count: Number.POSITIVE_INFINITY })
  return page.items
}
