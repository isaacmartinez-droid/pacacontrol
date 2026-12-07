import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, ChevronRight, CircleAlert, Package, Plus } from 'lucide-react'
import { Link } from 'react-router-dom'
import Topbar from '../components/layout/Topbar'
import WeekSalesChart from '../components/dashboard/WeekSalesChart'
import FitAmount from '../components/common/FitAmount'
import { formatCurrency } from '../utils/currency'
import { getBusinessHour } from '../utils/dates'
import { useAuth } from '../context/AuthContext'
import { useAlerts } from '../context/AlertsContext'
import { usePacaData } from '../context/PacaDataContext'
import { calculateDashboardFinancials, calculateWeekSales } from '../utils/dashboardFinancials'
import { buildAttentionItems, daysSince, soldRatio } from '../utils/dashboardAttention'
import { calculateBaleFinancials, getActiveBale } from '../utils/baleFinancials'
import { getBusinessTerms, inventoryQuantityLabel } from '../utils/businessProfile'

const toneDot = { warning: 'bg-amber-500', danger: 'bg-cs-danger', neutral: 'bg-cs-line-strong' }
const paymentChip = {
  paid: ['Pagado', 'bg-cs-success-soft text-cs-success'],
  partial: ['Abonado', 'bg-amber-50 text-amber-800'],
  pending: ['Pendiente', 'bg-amber-50 text-amber-800'],
}

// Inicio organizado por las preguntas del dueño: ¿cómo voy?, ¿qué requiere
// mi atención?, ¿dónde está mi dinero? y ¿cómo se mueve la mercadería?
function DashboardPage() {
  const { user } = useAuth()
  const { data, isLoading } = usePacaData()
  const { notifications } = useAlerts()
  const [currentHour, setCurrentHour] = useState(() => getBusinessHour())
  const terms = getBusinessTerms(data.businessProfile)

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentHour(getBusinessHour()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const today = calculateDashboardFinancials(data, 'today')
  const week = calculateDashboardFinancials(data, 'week')
  const month = calculateDashboardFinancials(data, 'month')
  const weekChart = calculateWeekSales(data.sales)
  const attention = buildAttentionItems({ sales: data.sales, bales: data.bales, alerts: notifications, terms })
  const activeBales = data.bales.filter((bale) => !bale.isArchived)
  const toRecover = activeBales.reduce((sum, bale) => sum + Math.max(0, calculateBaleFinancials(bale).investmentRemaining), 0)
  const currentBale = getActiveBale(data.bales)
  const currentBaleFinancials = currentBale ? calculateBaleFinancials(currentBale) : null
  const recentSales = useMemo(
    () => [...data.sales].sort((a, b) => String(b.soldAt).localeCompare(String(a.soldAt))).slice(0, 3),
    [data.sales],
  )
  const todayLabel = new Intl.DateTimeFormat('es-NI', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Managua' }).format(new Date())
  const firstName = getFirstName(user)

  const moneyTiles = [
    { label: 'Cobrado este mes', value: month.collected, detail: `Efectivo ${formatCurrency(month.cashCollected)}`, to: '/caja' },
    { label: 'Gastos este mes', value: month.operatingExpenses, detail: 'Gastos registrados', to: '/gastos' },
    { label: 'Te deben', value: month.receivables, detail: 'Al día de hoy', to: '/clientes', warning: month.receivables > 0 },
    { label: 'Por recuperar', value: toRecover, detail: `De ${activeBales.length} ${activeBales.length === 1 ? terms.purchaseSingularLower : terms.purchasePluralLower}`, to: '/pacas' },
  ]

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <Topbar eyebrow={todayLabel} title={`${getGreeting(currentHour)}${firstName ? `, ${firstName}` : ''}`} />
      <div className="page-content pb-4 pt-3 md:pb-8">
        {/* Teléfono: una columna en el orden de las preguntas (order-*). Computadora: dos columnas. */}
        <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(20rem,0.8fr)] lg:items-start xl:gap-6">
          <div className="contents lg:block lg:space-y-5">
            {/* 1. ¿Cómo voy? */}
            <section aria-labelledby="sales-today-title" className="order-1 rounded-3xl bg-cs-panel p-5 text-white sm:p-6">
              <div className="flex items-center justify-between gap-3">
                <h2 id="sales-today-title" className="text-xs font-bold uppercase tracking-[0.06em] text-cs-on-panel-muted">Vendiste hoy</h2>
                <span className="text-[13px] font-semibold text-cs-on-panel-muted">{today.ordersCount} {today.ordersCount === 1 ? 'venta' : 'ventas'}</span>
              </div>
              <FitAmount as="p" minSize={20} className="mt-2 text-[2.5rem] font-extrabold leading-[2.75rem] tracking-tight tabular-nums">{formatCurrency(today.ordersTotal)}</FitAmount>
              <p className="mt-1.5 text-[13px] font-semibold text-cs-on-panel-muted">Ganancia estimada {signedAmount(today.grossResult)} · cobraste {formatCurrency(today.collected)}</p>
              {today.operatingExpenses > 0 && <p className="text-[13px] font-semibold text-cs-on-panel-muted">Después de gastos del día ({formatCurrency(today.operatingExpenses)}): {signedAmount(today.netResult)}{today.netResult < 0 ? ' · Pérdida' : ''}</p>}
              <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-2xl bg-white/10">
                {[['Esta semana', week], ['Este mes', month]].map(([label, values]) => (
                  <div key={label} className="min-w-0 bg-cs-panel/60 px-4 py-3">
                    <dt className="text-xs font-semibold text-cs-on-panel-muted">{label}</dt>
                    <FitAmount as="dd" className="mt-0.5 text-lg font-extrabold leading-7 tabular-nums">{formatCurrency(values.ordersTotal)}</FitAmount>
                    <dd className="text-xs text-cs-on-panel-muted">{values.ordersCount} {values.ordersCount === 1 ? 'venta' : 'ventas'}</dd>
                  </div>
                ))}
              </dl>
            </section>

            {/* 2. Requiere tu atención */}
            <section aria-labelledby="attention-title" className="order-2">
              <h2 id="attention-title" className="mb-3 text-[17px] font-bold">Requiere tu atención</h2>
              {attention.length ? (
                <ul className="divide-y divide-cs-line overflow-hidden rounded-3xl bg-cs-surface shadow-cs-card">
                  {attention.slice(0, 4).map((item) => (
                    <li key={item.id}>
                      <Link to={item.to} className="summary-card flex min-h-[4.25rem] items-center gap-3 px-4 py-3 hover:bg-[#fbfcfd]">
                        <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${toneDot[item.tone]}`} />
                        <span className="min-w-0 flex-1">
                          <span className="block text-[15px] font-bold leading-6">{item.title}</span>
                          <span className="block truncate text-[13px] leading-5 text-cs-muted">{item.detail}</span>
                        </span>
                        <ChevronRight aria-hidden="true" className="shrink-0 text-cs-muted" size={18} />
                      </Link>
                    </li>
                  ))}
                  {attention.length > 4 && (
                    <li><Link to="/alertas" className="summary-card flex min-h-12 items-center justify-center text-sm font-bold text-cs-accent hover:bg-cs-accent-soft">Ver los {attention.length} pendientes</Link></li>
                  )}
                </ul>
              ) : (
                <p className="flex items-center gap-3 rounded-3xl bg-cs-surface p-4 text-[15px] font-semibold shadow-cs-card"><CheckCircle2 aria-hidden="true" className="shrink-0 text-cs-success" size={22} />Todo al día: no hay cobros, entregas ni inventario pendientes.</p>
              )}
            </section>

            <div className="order-4"><WeekSalesChart week={weekChart} /></div>
          </div>

          <div className="contents lg:block lg:space-y-5">
            {/* 3. ¿Dónde está mi dinero? */}
            <section aria-labelledby="money-title" className="order-3">
              <h2 id="money-title" className="mb-3 text-[17px] font-bold">Tu dinero</h2>
              <div className="grid grid-cols-2 gap-3">
                {moneyTiles.map((tile) => (
                  <Link key={tile.label} to={tile.to} aria-label={`${tile.label}: ${formatCurrency(tile.value)}. Ver detalle`} className="summary-card flex min-w-0 flex-col rounded-3xl bg-cs-surface p-4 shadow-cs-card hover:bg-[#fbfcfd]">
                    <span className="text-[13px] font-semibold text-cs-muted">{tile.label}</span>
                    <FitAmount className={`mt-1 text-[1.375rem] font-extrabold leading-7 tracking-tight tabular-nums ${tile.warning ? 'text-amber-800' : ''}`}>{formatCurrency(tile.value)}</FitAmount>
                    <span className="mt-1 truncate text-xs text-cs-muted">{tile.detail}</span>
                  </Link>
                ))}
              </div>
            </section>

            {/* 4. ¿Cómo se mueve? */}
            <section aria-labelledby="current-bale-title" className="order-5">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 id="current-bale-title" className="text-[17px] font-bold">{terms.purchaseSingular} en venta</h2>
                <Link to="/pacas/nueva" className="summary-card inline-flex min-h-11 items-center gap-1.5 rounded-2xl bg-cs-accent-soft px-3.5 text-[13px] font-bold text-cs-on-accent-soft hover:bg-[#c8ebe9]"><Plus aria-hidden="true" size={16} strokeWidth={2.6} />Registrar {terms.purchaseSingularLower}</Link>
              </div>
              {currentBale ? (
                <article className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
                  <div className="flex items-start gap-3">
                    <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-cs-accent-soft text-cs-on-accent-soft"><Package aria-hidden="true" size={21} /></span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[17px] font-extrabold leading-6">{currentBale.code}</p>
                      <p className="text-[13px] text-cs-muted">Lleva {daysSince(currentBale.purchaseDate)} días · {currentBale.availablePieces} {inventoryQuantityLabel(currentBale.availablePieces, terms)} {currentBale.availablePieces === 1 ? 'disponible' : 'disponibles'}</p>
                    </div>
                  </div>
                  <div className="mt-4">
                    <div className="mb-1.5 flex items-baseline justify-between gap-3 text-[13px]">
                      <span className="font-semibold text-cs-muted">Vendido</span>
                      <span className="font-extrabold text-cs-accent">{Math.round(soldRatio(currentBale) * 100)} %</span>
                    </div>
                    <progress className="bale-progress block" value={Math.round(soldRatio(currentBale) * 100)} max="100" aria-label={`${Math.round(soldRatio(currentBale) * 100)} % vendido de ${currentBale.code}`} />
                  </div>
                  <p className="mt-4 flex items-baseline justify-between gap-3 rounded-2xl bg-cs-sunken px-4 py-3">
                    <span className="text-[13px] font-semibold text-cs-muted">Te falta recuperar</span>
                    <FitAmount className="text-lg font-extrabold leading-7 tabular-nums">{formatCurrency(currentBaleFinancials.investmentRemaining)}</FitAmount>
                  </p>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <Link to={`/pacas?paca=${encodeURIComponent(currentBale.id)}`} className="summary-card flex min-h-11 items-center justify-center rounded-2xl text-sm font-bold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft">Ver detalle</Link>
                    <Link to={`/ventas?paca=${encodeURIComponent(currentBale.id)}`} className="summary-card flex min-h-11 items-center justify-center rounded-2xl text-sm font-bold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft">Ver sus pedidos</Link>
                  </div>
                </article>
              ) : (
                <p className="rounded-3xl bg-cs-surface p-5 text-[15px] font-semibold text-cs-muted shadow-cs-card">No tienes {terms.purchasePluralLower} con existencias.</p>
              )}
            </section>

            <section aria-labelledby="recent-sales-title" className="order-6">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 id="recent-sales-title" className="text-[17px] font-bold">Últimos pedidos</h2>
                <Link to="/ventas" className="summary-card inline-flex min-h-11 items-center gap-1 rounded-xl px-2 text-sm font-bold text-cs-accent">Ver todos<ChevronRight aria-hidden="true" size={16} /></Link>
              </div>
              {recentSales.length ? (
                <ul className="divide-y divide-cs-line overflow-hidden rounded-3xl bg-cs-surface shadow-cs-card">
                  {recentSales.map((sale) => {
                    const [chipLabel, chipClass] = paymentChip[sale.paymentStatus] ?? paymentChip.pending
                    return (
                      <li key={sale.id} className="grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3">
                        <span aria-hidden="true" className="grid size-11 place-items-center rounded-full bg-cs-accent-soft text-[15px] font-extrabold text-cs-on-accent-soft">{initials(sale.customerName)}</span>
                        <span className="min-w-0">
                          <span className="block truncate text-[15px] font-bold leading-6">{sale.customerName}</span>
                          <span className="block truncate text-[13px] text-cs-muted">{sale.pieces} {inventoryQuantityLabel(sale.pieces, terms)} · {sale.dateLabel}</span>
                          {sale.balance > 0 && <span className="block text-[13px] font-bold text-amber-800">Debe {formatCurrency(sale.balance)}</span>}
                        </span>
                        <span className="flex flex-col items-end gap-1">
                          <span className="text-[17px] font-extrabold tabular-nums">{formatCurrency(sale.total)}</span>
                          <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${chipClass}`}>{chipLabel}</span>
                        </span>
                      </li>
                    )
                  })}
                </ul>
              ) : !isLoading && (
                <p className="flex items-center gap-3 rounded-3xl bg-cs-surface p-5 text-[15px] font-semibold text-cs-muted shadow-cs-card"><CircleAlert aria-hidden="true" size={20} />Todavía no registras ventas.</p>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  )
}

export default DashboardPage

function initials(name = '') {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '·'
}

function getGreeting(hour) {
  if (hour >= 5 && hour < 12) return 'Buenos días'
  if (hour >= 12 && hour < 19) return 'Buenas tardes'
  return 'Buenas noches'
}

function getFirstName(user) {
  const username = user?.user_metadata?.username ?? user?.email?.split('@')[0] ?? ''
  const firstName = username.split('.')[0].trim()
  return firstName ? firstName.charAt(0).toUpperCase() + firstName.slice(1).toLowerCase() : ''
}

function signedAmount(value) {
  return `${value < 0 ? '−' : ''}${formatCurrency(Math.abs(value))}`
}
