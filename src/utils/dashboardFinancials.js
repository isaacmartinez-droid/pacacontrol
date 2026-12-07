import { getActiveBale } from './baleFinancials.js'

export const BUSINESS_TIME_ZONE = 'America/Managua'
const dateKeyFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

const toNumber = (value) => Number(value) || 0

function getBaleInvestment(bale) {
  return (
    toNumber(bale.purchaseCost) +
    toNumber(bale.acquisitionTransport) +
    toNumber(bale.otherExpenses)
  )
}

export function getBusinessDateKey(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const parts = Object.fromEntries(dateKeyFormatter.formatToParts(date).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

export function getPeriodStartKey(period, now = new Date()) {
  const currentKey = getBusinessDateKey(now)
  if (period === 'today') return currentKey
  if (period === 'month') return `${currentKey.slice(0, 7)}-01`

  const currentDate = new Date(`${currentKey}T12:00:00Z`)
  const weekday = currentDate.getUTCDay() || 7
  currentDate.setUTCDate(currentDate.getUTCDate() - weekday + 1)
  return currentDate.toISOString().slice(0, 10)
}

export function calculateDashboardFinancials(data, period = 'month', now = new Date(), baleId = '') {
  const currentKey = getBusinessDateKey(now)
  const startKey = getPeriodStartKey(period, now)
  const isInPeriod = (value) => {
    const key = getBusinessDateKey(value)
    return key && key >= startKey && key <= currentKey
  }

  const periodSales = data.sales.filter((sale) => isInPeriod(sale.soldAt))
  const ordersTotal = periodSales.reduce((sum, sale) => sum + toNumber(sale.total), 0)
  const grossResult = periodSales.reduce((sum, sale) => sum + toNumber(sale.estimatedProfit), 0)
  const operatingExpenses = data.expenses
    .filter((expense) => isInPeriod(expense.expenseDate))
    .reduce((sum, expense) => sum + toNumber(expense.amount), 0)
  const payments = data.sales.flatMap((sale) => [
    { amount: toNumber(sale.firstPaymentAmount), method: sale.firstPaymentMethod, at: sale.firstPaymentAt },
    { amount: toNumber(sale.secondPaymentAmount), method: sale.secondPaymentMethod, at: sale.secondPaymentAt },
    ...(sale.additionalPayments ?? []).map((payment) => ({ amount: toNumber(payment.amount), method: payment.method, at: payment.paidAt })),
  ]).filter((payment) => payment.amount > 0 && isInPeriod(payment.at))
  const collected = payments.reduce((sum, payment) => sum + payment.amount, 0)
  const cashCollected = payments.filter((payment) => payment.method === 'cash').reduce((sum, payment) => sum + payment.amount, 0)
  const transferCollected = payments.filter((payment) => payment.method === 'transfer').reduce((sum, payment) => sum + payment.amount, 0)
  const receivables = data.sales.reduce((sum, sale) => sum + Math.max(0, toNumber(sale.balance)), 0)
  const activeBale = getActiveBale(data.bales, baleId)
  const baleInvestment = activeBale ? getBaleInvestment(activeBale) : 0
  const monthlyExpenseReserve = (data.monthlyExpenses ?? []).filter((expense) => expense.isActive)
    .reduce((sum, expense) => sum + toNumber(expense.monthlyAmount), 0)
  const inventoryValue = (data.baleInventory ?? []).filter((inventory) => inventory.isActive !== false).reduce(
    (sum, inventory) => sum + toNumber(inventory.availablePieces) * toNumber(inventory.estimatedUnitCost),
    0,
  )
  const pendingDeliveries = data.sales.filter((sale) => !sale.isArchived && sale.fulfillmentMethod === 'delivery' && sale.deliveryStatus !== 'delivered').length

  return {
    ordersCount: periodSales.length,
    // Ganancia estimada = suma de las ventas (antes de gastos generales).
    // Resultado neto = esa ganancia menos los gastos registrados del periodo.
    grossResult,
    netResult: grossResult - operatingExpenses,
    collected,
    receivables,
    operatingExpenses,
    monthlyExpenseReserve,
    baleInvestment,
    inventoryValue,
    ordersTotal,
    cashCollected,
    transferCollected,
    pendingDeliveries,
  }
}

const weekDayLabels = ['L', 'M', 'M', 'J', 'V', 'S', 'D']

function shiftDateKey(key, days) {
  const date = new Date(`${key}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

// Porcentaje frente a los mismos días de la semana anterior. Con una base
// pequeña (menos de C$500) o un cambio de más de ±300 % el porcentaje engaña:
// en ese caso no se da y el inicio muestra el monto anterior.
export const MIN_WEEK_BASE = 500
export function weekChange(current, previous) {
  if (!(previous >= MIN_WEEK_BASE)) return null
  const change = (current - previous) / previous
  return Math.abs(change) > 3 ? null : change
}

// Ventas registradas por día de la semana actual (lunes a domingo, hora de
// Nicaragua) y el mismo día de la semana anterior, para la gráfica del inicio.
export function calculateWeekSales(sales, now = new Date()) {
  const todayKey = getBusinessDateKey(now)
  const mondayKey = getPeriodStartKey('week', now)
  const totals = new Map()
  for (const sale of sales) {
    const key = getBusinessDateKey(sale.soldAt)
    if (key) totals.set(key, (totals.get(key) ?? 0) + toNumber(sale.total))
  }
  const days = weekDayLabels.map((label, index) => {
    const key = shiftDateKey(mondayKey, index)
    return {
      key,
      label,
      total: key <= todayKey ? totals.get(key) ?? 0 : 0,
      previousTotal: totals.get(shiftDateKey(key, -7)) ?? 0,
      isToday: key === todayKey,
      isFuture: key > todayKey,
    }
  })
  const weekTotal = days.reduce((sum, day) => sum + day.total, 0)
  const previousToDate = days.filter((day) => !day.isFuture).reduce((sum, day) => sum + day.previousTotal, 0)
  return {
    days,
    weekTotal,
    previousToDate,
    change: weekChange(weekTotal, previousToDate),
  }
}
