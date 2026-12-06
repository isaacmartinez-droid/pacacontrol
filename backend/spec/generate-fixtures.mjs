// Genera los casos de oro ejecutando los cálculos JS vigentes.
//   node backend/spec/generate-fixtures.mjs           escribe fixtures/*.json
//   node backend/spec/generate-fixtures.mjs --check   falla si están desactualizados
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { calculateDashboardFinancials, getBusinessDateKey, getPeriodStartKey } from '../../src/utils/dashboardFinancials.js'
import { allocateBaleCollections, calculateBaleFinancials, getActiveBale, getBaleSales } from '../../src/utils/baleFinancials.js'
import { calculateCashReconciliation } from '../../src/utils/cashReconciliation.js'
import { buildAlerts, normalizeAlertSettings, reconcileAlertReads } from '../../src/utils/alerts.js'
import { summarizeExpenses } from '../../src/utils/expensePlanning.js'
import {
  calculateBaseRecommendedPrice, calculatePriceMargin, calculatePricingPlan, calculateRecommendedPrice,
  normalizePricingRules, summarizePriceLines,
} from '../../src/utils/pricing.js'

// El dinero se calcula como número y se escribe como texto decimal con 2 cifras.
const moneyKeys = new Set([
  'total', 'paidAmount', 'balance', 'estimatedProfit', 'amount', 'monthlyAmount', 'unitPrice', 'merchandiseTotal',
  'firstPaymentAmount', 'secondPaymentAmount', 'purchaseCost', 'acquisitionTransport', 'otherExpenses',
  'targetProfitAmount', 'currentRevenue', 'collectedAmount', 'estimatedUnitCost', 'recommendedUnitPrice',
  'netResult', 'collected', 'receivables', 'operatingExpenses', 'monthlyExpenseReserve', 'baleInvestment',
  'inventoryValue', 'ordersTotal', 'cashCollected', 'transferCollected', 'investment', 'revenue', 'pending', 'target',
  'investmentRemaining', 'targetRemaining', 'cashResult', 'result', 'projectedProfit', 'requiredAveragePrice',
  'opening', 'otherIncome', 'otherOutflows', 'counted', 'cashExpenses', 'expected', 'difference',
  'spent', 'reserve', 'reserveRemaining', 'unitCost', 'targetProfit', 'customPrice', 'price',
  'economic', 'standard', 'premium', 'targetRevenue', 'baseRecommendedPrice',
])
const money = (value) => {
  const text = value.toFixed(2)
  return text === '-0.00' ? '0.00' : text
}
function serialize(value, key = '') {
  if (typeof value === 'number' && moneyKeys.has(key)) return money(value)
  if (Array.isArray(value)) return value.map((item) => serialize(item))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, serialize(item, name)]))
  return value
}

const files = {}
function add(file, fn, name, input, expected) {
  (files[file] ??= []).push({ name, fn, input: serialize(input), expected: serialize(expected) })
}

// ---------- Fechas ----------
for (const value of ['2026-09-18T04:00:00Z', '2026-09-18T05:59:59Z', '2026-09-18T06:00:00Z', '2026-01-01T05:59:59Z', '2026-09-17'])
  add('dates', 'businessDateKey', value, { value }, getBusinessDateKey(value))
for (const [period, now] of [
  ['today', '2026-09-18T04:00:00Z'], ['month', '2026-10-01T05:00:00Z'], ['week', '2026-09-10T18:00:00Z'],
  ['week', '2026-09-14T06:00:00Z'], ['week', '2026-09-14T05:59:59Z'], ['week', '2026-09-20T18:00:00Z'], ['week', '2027-01-01T18:00:00Z'],
]) add('dates', 'periodStartKey', `${period} en ${now}`, { period, now }, getPeriodStartKey(period, new Date(now)))

// ---------- Dashboard ----------
const emptyStore = { sales: [], expenses: [], monthlyExpenses: [], bales: [], baleInventory: [] }
function dashboard(name, data, period, now, baleId = '') {
  const input = { ...emptyStore, ...data }
  add('dashboard', 'dashboardFinancials', name, { data: input, period, now, baleId }, calculateDashboardFinancials(input, period, new Date(now), baleId))
}
const boundaryDates = ['2026-08-31T23:59:59-06:00', '2026-09-01T00:00:00-06:00', '2026-09-13T23:59:59-06:00', '2026-09-14T00:00:00-06:00', '2026-09-16T23:59:59-06:00', '2026-09-17T00:00:00-06:00', '2026-09-18T00:00:00-06:00']
const boundaryData = {
  sales: boundaryDates.map((at) => ({ soldAt: at, total: 100, estimatedProfit: 40, firstPaymentAmount: 20, firstPaymentMethod: 'cash', firstPaymentAt: at, secondPaymentAmount: 30, secondPaymentMethod: 'transfer', secondPaymentAt: at, additionalPayments: [{ amount: 5, method: 'cash', paidAt: at }, { amount: 10, method: 'transfer', paidAt: at }] })),
  expenses: boundaryDates.map((at) => ({ expenseDate: at.slice(0, 10), amount: 7 })),
}
const stateData = {
  sales: [{ soldAt: '2026-08-01T18:00:00Z', balance: 50, fulfillmentMethod: 'delivery', deliveryStatus: 'ready' }],
  bales: [{ id: 'old', purchaseDate: '2026-08-01', purchaseCost: 7000, availablePieces: 10 }],
  baleInventory: [{ availablePieces: 10, estimatedUnitCost: 20, isActive: true }, { availablePieces: 50, estimatedUnitCost: 20, isActive: false }],
  monthlyExpenses: [{ monthlyAmount: 500, isActive: true }, { monthlyAmount: 300, isActive: false }],
}
for (const period of ['today', 'week', 'month']) {
  dashboard(`límites de Nicaragua: ${period}`, boundaryData, period, '2026-09-17T18:00:00Z')
  dashboard(`los KPI de estado no dependen del período: ${period}`, stateData, period, '2026-09-17T18:00:00Z')
}
dashboard('cobro del período de una venta anterior', { sales: [{ soldAt: '2026-08-28T15:00:00Z', estimatedProfit: 300, firstPaymentAmount: 100, firstPaymentAt: '2026-08-28T15:00:00Z', firstPaymentMethod: 'cash', secondPaymentAmount: 200, secondPaymentAt: '2026-09-10T15:00:00Z', secondPaymentMethod: 'transfer', total: 300, balance: 0 }] }, 'month', '2026-09-10T18:00:00Z')
dashboard('separa resultado, cobros y cuentas por cobrar', {
  sales: [
    { soldAt: '2026-09-07T15:00:00Z', estimatedProfit: 100, firstPaymentAmount: 50, firstPaymentAt: '2026-09-07T15:00:00Z', firstPaymentMethod: 'cash', secondPaymentAmount: 50, secondPaymentAt: '2026-09-08T15:00:00Z', secondPaymentMethod: 'transfer', total: 100, balance: 0, customerId: 'customer-1', fulfillmentMethod: 'delivery', deliveryStatus: 'to_prepare' },
    { soldAt: '2026-08-20T15:00:00Z', estimatedProfit: 500, total: 200, balance: 200 },
  ],
  expenses: [{ expenseDate: '2026-09-07', amount: 20 }],
  bales: [{ id: 'b', purchaseDate: '2026-09-01', purchaseCost: 10000, acquisitionTransport: 300, otherExpenses: 160 }],
  baleInventory: [{ availablePieces: 10, estimatedUnitCost: 20, isActive: true }],
}, 'month', '2026-09-10T18:00:00Z')
dashboard('la reserva mensual no es un gasto', { expenses: [{ expenseDate: '2026-09-15', amount: 200 }, { expenseDate: '2026-08-15', amount: 1000 }], monthlyExpenses: [{ monthlyAmount: 500, isActive: true }, { monthlyAmount: 300, isActive: true }, { monthlyAmount: 1000, isActive: false }] }, 'month', '2026-09-15T18:00:00Z')
dashboard('un pago de más tarde hoy sí cuenta (a diferencia del arqueo)', { sales: [{ soldAt: '2026-09-17T15:00:00Z', total: 80, firstPaymentAmount: 80, firstPaymentMethod: 'card', firstPaymentAt: '2026-09-17T22:00:00Z' }] }, 'today', '2026-09-17T18:00:00Z')
dashboard('un pedido archivado no suma entregas pendientes pero sí deuda', { sales: [{ soldAt: '2026-08-01T18:00:00Z', isArchived: true, balance: 75.5, fulfillmentMethod: 'delivery', deliveryStatus: 'ready' }] }, 'month', '2026-09-17T18:00:00Z')
const twoBales = { bales: [{ id: 'old', purchaseDate: '2026-09-01', purchaseCost: 7000, availablePieces: 10 }, { id: 'today', purchaseDate: '2026-09-15', purchaseCost: 8550, availablePieces: 20 }, { id: 'archived', purchaseDate: '2026-09-16', purchaseCost: 4000, isArchived: true }] }
for (const id of ['', 'today', 'old', 'archived']) dashboard(`inversión con baleId "${id}"`, twoBales, 'month', '2026-09-17T18:00:00Z', id)
dashboard('negocio vacío', {}, 'month', '2026-09-17T18:00:00Z')

// ---------- Compras (pacas) ----------
const activeBale = (name, bales, selectedId = '') => add('bales', 'activeBale', name, { bales, selectedId }, getActiveBale(bales, selectedId)?.id ?? null)
const trio = (fresh, old) => [{ id: 'new', purchaseDate: '2026-09-10', availablePieces: fresh }, { id: 'archived', purchaseDate: '2026-07-01', availablePieces: 30, isArchived: true }, { id: 'old', purchaseDate: '2026-08-01', availablePieces: old }]
activeBale('la más antigua con existencias', trio(20, 1))
activeBale('avanza al agotarse', trio(20, 0))
activeBale('respeta la selección aunque esté agotada', trio(20, 0), 'old')
activeBale('ignora una selección archivada', trio(20, 0), 'archived')
activeBale('todas agotadas: la más antigua', trio(0, 0))
activeBale('sin compras', [])
activeBale('desempate por creación y código', [
  { id: 'b', code: 'PAC-0002', purchaseDate: '2026-09-01', createdAt: '2026-09-01T18:00:00Z', availablePieces: 5 },
  { id: 'a', code: 'PAC-0001', purchaseDate: '2026-09-01', createdAt: '2026-09-01T18:00:00Z', availablePieces: 5 },
  { id: 'c', code: 'PAC-0003', purchaseDate: '2026-09-01', createdAt: '2026-09-01T19:00:00Z', availablePieces: 5 },
])
const mixedSales = [{ id: 'old', items: [{ baleId: 'a' }] }, { id: 'mixed', items: [{ baleId: 'a' }, { baleId: 'a' }, { baleId: 'b' }] }, { id: 'other', items: [{ baleId: 'b' }] }, { id: 'empty', items: [] }]
for (const baleId of ['a', 'b', 'missing', '']) add('bales', 'baleSales', `pedidos de "${baleId}"`, { sales: mixedSales, baleId }, getBaleSales(mixedSales, baleId).map((sale) => sale.id))

const collections = (name, sales) => add('bales', 'allocateBaleCollections', name, { sales }, Object.fromEntries([...allocateBaleCollections(sales)].map(([id, value]) => [id, money(value)])))
const twoItems = [{ baleId: 'a', quantity: 4, unitPrice: 100 }, { baleId: 'b', quantity: 3, unitPrice: 200 }]
collections('cobro parcial entre dos pacas, sin delivery', [{ total: 1100, paidAmount: 550, items: twoItems }])
collections('pagado completo', [{ total: 1100, paidAmount: 1100, items: twoItems }])
collections('sin pago', [{ total: 1100, paidAmount: 0, items: twoItems }])
collections('pago mayor que el total se limita a 1', [{ total: 1000, paidAmount: 1500, items: twoItems }])
collections('total cero no divide', [{ total: 0, paidAmount: 0, items: twoItems }])
collections('se redondea al final, no por pedido', Array.from({ length: 3 }, () => ({ total: 30, paidAmount: 10, items: [{ baleId: 'a', quantity: 1, unitPrice: 10 }] })))

const financials = (name, bale, inventory = [], expenses = []) => add('bales', 'baleFinancials', name, { bale, inventory, expenses }, calculateBaleFinancials(bale, inventory, expenses))
financials('agotada con ganancia final de 4000', { id: 'b', purchaseCost: 7000, currentRevenue: 11000, collectedAmount: 11000, availablePieces: 0, targetProfitAmount: 4000 })
financials('no mezcla deuda, inversión ni gastos generales', { id: 'b', purchaseCost: 7000, currentRevenue: 5000, collectedAmount: 3000, availablePieces: 50, targetProfitAmount: 4000 }, [{ baleId: 'b', availablePieces: 50, recommendedUnitPrice: 140 }, { baleId: 'x', availablePieces: 9, recommendedUnitPrice: 999 }], [{ baleId: 'b', amount: 200 }, { amount: 500 }])
financials('pérdida y precio promedio con decimales', { id: 'b', purchaseCost: 1000, acquisitionTransport: 50.25, otherExpenses: 10.5, currentRevenue: 100, collectedAmount: 40, availablePieces: 7, targetProfitAmount: 0 })

// ---------- Gastos ----------
const monthExpenses = { expenses: [{ id: 'e1', expenseDate: '2026-09-15', amount: 200 }, { id: 'e2', expenseDate: '2026-08-15', amount: 1000 }], commitments: [{ monthlyAmount: 500, isActive: true }, { monthlyAmount: 300, isActive: true }, { monthlyAmount: 1000, isActive: false }] }
for (const month of ['2026-09', '2026-08', '2026-07']) {
  const { movements, ...totals } = summarizeExpenses(monthExpenses.expenses, monthExpenses.commitments, month)
  add('expenses', 'expenseSummary', `resumen de ${month}`, { ...monthExpenses, month }, { ...totals, movementIds: movements.map((item) => item.id) })
}

// ---------- Arqueo ----------
function cash(name, data, form, now) {
  const input = { sales: [], expenses: [], ...data }
  const full = { opening: 0, otherIncome: 0, otherOutflows: 0, counted: 0, ...form }
  const { unknownExpenses, ...totals } = calculateCashReconciliation(input, full, new Date(now))
  add('cash', 'cashReconciliation', name, { data: input, form: full, now }, { ...totals, unknownExpenseCount: unknownExpenses.length })
}
const day = { startDate: '2026-09-17', endDate: '2026-09-17' }
cash('pagos en efectivo por fecha local', {
  sales: [{ firstPaymentAmount: 800, firstPaymentMethod: 'cash', firstPaymentAt: '2026-09-18T04:00:00Z', secondPaymentAmount: 500, secondPaymentMethod: 'transfer', secondPaymentAt: '2026-09-17T18:00:00Z', additionalPayments: [{ amount: 200, method: 'cash', paidAt: '2026-09-17T19:00:00Z' }, { amount: 100, method: 'cash', paidAt: '2026-09-18T06:00:00Z' }] }],
  expenses: [{ amount: 100, paymentMethod: 'cash', expenseDate: '2026-09-17' }, { amount: 500, paymentMethod: 'transfer', expenseDate: '2026-09-17' }],
}, { ...day, opening: 300, otherIncome: 50, otherOutflows: 200, counted: 1000 }, '2026-09-19T00:00:00Z')
const futurePayment = { sales: [{ firstPaymentAmount: 100, firstPaymentMethod: 'cash', firstPaymentAt: '2026-09-17T22:00:00Z' }] }
cash('un pago futuro no cuenta', futurePayment, day, '2026-09-17T21:00:00Z')
cash('un pago en el instante exacto cuenta', futurePayment, day, '2026-09-17T22:00:00Z')
cash('los gastos desconocidos se advierten y no se restan', { expenses: [{ amount: 50, paymentMethod: 'unknown', expenseDate: '2026-09-17' }, { amount: 100, paymentMethod: 'unknown', expenseDate: '2026-09-17' }, { amount: 900, paymentMethod: 'unknown', expenseDate: '2026-08-17' }] }, day, '2026-09-19T00:00:00Z')
const september = { startDate: '2026-09-01', endDate: '2026-09-30', opening: 0.1, otherIncome: 0.2 }
cash('caja cuadrada sin ruido flotante', {}, { ...september, counted: 0.3 }, '2026-10-02T00:00:00Z')
cash('sobrante de diez centavos', {}, { ...september, counted: 0.4 }, '2026-10-02T00:00:00Z')

// ---------- Alertas ----------
const now = '2026-09-07T18:00:00Z'
const later = (ms) => new Date(Date.parse(now) + ms).toISOString()
const hour = 3600000
const category = (extra) => ({ id: 'cat-1', name: 'Camisas', receivedPieces: 100, availablePieces: 10, ...extra })
const sale = (extra) => ({ id: 'sale-1', customerId: 'customer-1', customerName: 'Cliente de prueba', fulfillmentMethod: 'delivery', hasDeliveryStatus: true, paymentStatus: 'paid', deliveryStatus: 'to_prepare', soldAt: '2026-09-06T18:00:00Z', dateLabel: '6 sept 2026', balance: 0, isArchived: false, ...extra })
const bale = (extra) => ({ id: 'bale-1', code: 'PAC-0001', receivedPieces: 100, soldPieces: 0, availablePieces: 90, damagedPieces: 10, isArchived: false, ...extra })
const pacas = { vocabulary: { purchaseSingular: 'Paca', purchasePlural: 'Pacas', inventoryUnitSingular: 'Pieza', inventoryUnitPlural: 'Piezas' } }
function alerts(name, data, settings = {}, at = now) {
  const input = { businessProfile: null, categories: [], sales: [], bales: [], ...data }
  const rules = normalizeAlertSettings(settings)
  add('alerts', 'buildAlerts', name, { data: input, settings: rules, now: at }, buildAlerts(input, rules, Date.parse(at)))
}
alerts('tienda vacía', {})
alerts('categoría nunca usada', { categories: [category({ receivedPieces: 0, availablePieces: 0 })] })
for (const availablePieces of [11, 10, 1, 0]) alerts(`stock ${availablePieces} con límite 10`, { categories: [category({ availablePieces })] })
for (const availablePieces of [1, 0]) alerts(`stock ${availablePieces} con límite 0`, { categories: [category({ availablePieces })] }, { stockLimit: 0 })
alerts('entrega un milisegundo antes de 24 h', { sales: [sale()] }, {}, later(-1))
alerts('entrega a las 24 h exactas', { sales: [sale()] })
for (const extra of [{ fulfillmentMethod: 'pickup' }, { deliveryStatus: 'ready' }, { deliveryStatus: 'on_the_way' }, { deliveryStatus: 'delivered' }, { paymentStatus: 'pending' }, { customerId: null }, { isArchived: true }, { soldAt: '2026-09-08T18:00:00Z' }])
  alerts(`sin aviso de entrega: ${JSON.stringify(extra)}`, { sales: [sale(extra)] })
const debt = (extra) => sale({ paymentStatus: 'partial', balance: 150, lastPaymentAt: '2026-09-06T18:00:00Z', ...extra })
for (const [label, offset] of [['24 h menos 1 ms', -1], ['24 h', 0], ['29 h menos 1 ms', 5 * hour - 1], ['29 h', 5 * hour], ['34 h', 10 * hour]]) alerts(`deuda a las ${label}`, { sales: [debt()] }, {}, later(offset))
alerts('agrupa deudas por cliente y usa la referencia más antigua', { sales: [debt({ balance: 100 }), debt({ id: 'sale-2', balance: 75, paymentStatus: 'pending', lastPaymentAt: '2026-09-07T17:00:00Z' })] })
alerts('formato de deuda de cuatro cifras, sin separador', { sales: [debt({ balance: 1234.5 })] })
alerts('formato de deuda de cinco cifras, con punto', { sales: [debt({ balance: 12345.67 })] })
alerts('archivar retira avisos operativos y conserva la deuda', { bales: [bale({ isArchived: true, availablePieces: 0, soldPieces: 90 })], sales: [sale({ isArchived: true }), debt({ id: 'debt', isArchived: true, balance: 200 })] })
alerts('daños por compra, sin mezclar', { bales: [bale(), bale({ id: 'bale-2', receivedPieces: 1000, damagedPieces: 9 })] })
alerts('porcentaje de daños con un decimal', { bales: [bale({ receivedPieces: 80, damagedPieces: 9, availablePieces: 71 })] })
alerts('compra agotada', { bales: [bale({ soldPieces: 90, availablePieces: 0 })] })
alerts('agotada solo por daños no avisa como vendida', { bales: [bale({ damagedPieces: 100, availablePieces: 0 })] })
const combined = { categories: [category({ availablePieces: 0 })], sales: [sale()], bales: [bale()] }
alerts('orden por prioridad', combined)
alerts('vocabulario de pacas', { ...combined, businessProfile: pacas })
alerts('límites propios', { ...combined, categories: [category()] }, { stockLimit: 5, deliveryHours: 48, damagePercent: 20 })
alerts('reglas desactivadas', combined, { stockEnabled: false, deliveryEnabled: false, damageEnabled: false, debtEnabled: false })
for (const settings of [{}, { stockLimit: 5 }, { damagePercent: 101, deliveryHours: -1, stockLimit: 1.2 }, { deliveryEnabled: false }, { stockLimit: '5' }])
  add('alerts', 'normalizeAlertSettings', JSON.stringify(settings), settings, normalizeAlertSettings(settings))
for (const [name, reads, active] of [['sigue leída', { 'stock:cat-1': 'low' }, [{ id: 'stock:cat-1', revision: 'low' }]], ['cambió de revisión', { 'stock:cat-1': 'low' }, [{ id: 'stock:cat-1', revision: 'empty' }]], ['se resolvió', { 'stock:cat-1': 'low' }, []]])
  add('alerts', 'reconcileAlertReads', name, { reads, alerts: active }, reconcileAlertReads(reads, active))

// ---------- Precios ----------
for (const input of [
  { unitCost: 100, targetProfit: 3000, sellablePieces: 100 }, { unitCost: 72.22, targetProfit: 3000, sellablePieces: 100 },
  { unitCost: 100, targetProfit: 0, sellablePieces: 10 }, { unitCost: 100.01, targetProfit: 0, sellablePieces: 10 }, { unitCost: 100, targetProfit: 10, sellablePieces: 0 },
]) add('pricing', 'baseRecommendedPrice', JSON.stringify(input), input, { price: calculateBaseRecommendedPrice(input.unitCost, input.targetProfit, input.sellablePieces) })
const base = { unitCost: 100, targetProfit: 3000, sellablePieces: 100 }
for (const [name, input] of [
  ['económico', { ...base, priceLevel: 'economic' }], ['normal', { ...base, priceLevel: 'standard' }], ['premium', { ...base, priceLevel: 'premium' }],
  ['personalizado no se redondea', { ...base, priceLevel: 'custom', customPrice: 137 }],
  ['precio fijo de categoría', { unitCost: 72.22, targetProfit: 3000, sellablePieces: 100, priceLevel: 'economic', categoryPrices: { economic: 180 } }],
  ['precio fijo de otro nivel no aplica', { ...base, priceLevel: 'standard', categoryPrices: { economic: 180 } }],
]) add('pricing', 'recommendedPrice', name, input, { price: calculateRecommendedPrice(input) })
const lines = [{ quantity: 1, unitPrice: 60 }, { quantity: 2, unitPrice: 90 }]
add('pricing', 'summarizePriceLines', 'precios distintos', { lines }, summarizePriceLines(lines))
add('pricing', 'priceMargin', '120 con costo 72', { price: 120, unitCost: 72 }, calculatePriceMargin(120, 72))
add('pricing', 'priceMargin', 'precio cero', { price: 0, unitCost: 72 }, calculatePriceMargin(0, 72))
for (const rules of [{}, { roundingStep: 7 }, { roundingStep: 10 }, { minimumPrice: 100, maximumPrice: 50 }, { standardFactor: 0.5 }])
  add('pricing', 'normalizePricingRules', JSON.stringify(rules), rules, normalizePricingRules(rules))
const planInput = { investment: 7000, targetProfit: 3000, entries: [{ quantity: 60, damagedPieces: 2, priceLevel: 'economic' }, { quantity: 40, priceLevel: 'premium' }] }
const { targetRevenue, weightedPieces, baseRecommendedPrice } = calculatePricingPlan(planInput)
add('pricing', 'pricingPlan', 'plan ponderado con reglas por defecto', planInput, { targetRevenue, weightedPieces, baseRecommendedPrice })

const directory = new URL('./fixtures/', import.meta.url)
const check = process.argv.includes('--check')
if (!check) mkdirSync(directory, { recursive: true })
let stale = 0
for (const [name, cases] of Object.entries(files)) {
  const content = JSON.stringify({ source: 'backend/spec/generate-fixtures.mjs', cases }, null, 2) + '\n'
  const path = new URL(`${name}.json`, directory)
  if (check) {
    let current = ''
    try { current = readFileSync(path, 'utf8').replaceAll('\r\n', '\n') } catch { /* falta el archivo */ }
    if (current !== content) { stale += 1; console.error(`Desactualizado: ${name}.json`) }
  } else writeFileSync(path, content)
  console.log(`${name}: ${cases.length} casos`)
}
if (stale) process.exit(1)
