import { getBusinessDateKey } from './dashboardFinancials.js'

// Una compra "no se mueve" cuando lleva al menos 30 días y vendió menos de la mitad.
export const SLOW_MOVING_DAYS = 30
export const SLOW_MOVING_SOLD_RATIO = 0.5

const money = (value) => `C$${Math.round(Number(value) || 0).toLocaleString('en-US')}`

export function daysSince(dateKey, now = new Date()) {
  const today = getBusinessDateKey(now)
  if (!dateKey || !today) return 0
  const start = Date.parse(`${String(dateKey).slice(0, 10)}T12:00:00Z`)
  const end = Date.parse(`${today}T12:00:00Z`)
  return Number.isFinite(start) ? Math.max(0, Math.round((end - start) / 86400000)) : 0
}

export function soldRatio(bale) {
  const sellable = Math.max(0, (Number(bale.receivedPieces) || 0) - (Number(bale.damagedPieces) || 0))
  return sellable > 0 ? Math.min(1, (Number(bale.soldPieces) || 0) / sellable) : 0
}

export function getSlowMovingBales(bales = [], now = new Date()) {
  return bales
    .filter((bale) => !bale.isArchived && bale.availablePieces > 0)
    .map((bale) => ({ bale, days: daysSince(bale.purchaseDate, now), ratio: soldRatio(bale) }))
    .filter(({ days, ratio }) => days >= SLOW_MOVING_DAYS && ratio < SLOW_MOVING_SOLD_RATIO)
    .sort((a, b) => b.days - a.days)
}

// Filas de "Requiere tu atención": una por tipo de pendiente, ordenadas por urgencia.
export function buildAttentionItems({ sales = [], bales = [], alerts = [], now = new Date(), terms }) {
  const items = []
  const debtors = new Set(sales.filter((sale) => sale.customerId && sale.balance > 0).map((sale) => sale.customerId))
  const receivables = sales.reduce((sum, sale) => sum + Math.max(0, Number(sale.balance) || 0), 0)
  if (receivables > 0) {
    items.push({
      id: 'debt', tone: 'warning', to: '/clientes',
      title: `Te deben ${money(receivables)}`,
      detail: debtors.size > 0 ? `${debtors.size} ${debtors.size === 1 ? 'cliente con saldo' : 'clientes con saldo'}` : 'Ventas con saldo pendiente',
    })
  }

  const byType = (type) => alerts.filter((alert) => alert.type === type)
  const deliveries = byType('delivery')
  if (deliveries.length) {
    items.push({
      id: 'delivery', tone: 'warning', to: '/ventas',
      title: `${deliveries.length} ${deliveries.length === 1 ? 'entrega pagada sin preparar' : 'entregas pagadas sin preparar'}`,
      detail: deliveries.length === 1 ? deliveries[0].title.replace('Revisar entrega: ', '') : 'Revisa tus pedidos',
    })
  }

  const stock = byType('stock')
  if (stock.length) {
    const empty = stock.filter((alert) => alert.revision === 'empty').length
    items.push({
      id: 'stock', tone: empty ? 'danger' : 'warning', to: stock.length === 1 ? stock[0].to : '/inventario',
      title: stock.length === 1 ? stock[0].title : `${stock.length} categorías con poco inventario`,
      detail: stock.length === 1 ? stock[0].description.split('.')[0] : `${empty} sin existencias`,
    })
  }

  const slow = getSlowMovingBales(bales, now)
  if (slow.length) {
    const [first] = slow
    items.push({
      id: 'slow', tone: 'warning', to: `/pacas?paca=${encodeURIComponent(first.bale.id)}`,
      title: `${first.bale.code}: lleva ${first.days} días y vendió ${Math.round(first.ratio * 100)} %`,
      detail: slow.length > 1 ? `${slow.length} ${terms.purchasePluralLower} se mueven lento` : `Mercadería que se mueve lento`,
    })
  }

  for (const type of ['bale', 'damage']) {
    const list = byType(type)
    if (!list.length) continue
    items.push({
      id: type, tone: type === 'damage' ? 'danger' : 'neutral', to: list[0].to,
      title: list.length === 1 ? list[0].title : `${list.length} ${type === 'bale' ? `${terms.purchasePluralLower} agotadas` : `${terms.purchasePluralLower} con daños elevados`}`,
      detail: list.length === 1 ? list[0].detail : 'Revisa su resultado',
    })
  }
  return items
}
