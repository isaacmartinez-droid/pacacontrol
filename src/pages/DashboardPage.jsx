import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Banknote,
  Boxes,
  CircleDollarSign,
  HandCoins,
  Info,
  PackageCheck,
  Plus,
  ReceiptText,
  TrendingUp,
  TriangleAlert,
  Truck,
  WalletCards,
} from 'lucide-react'
import ActiveBaleCard from '../components/dashboard/ActiveBaleCard'
import RecentSaleCard from '../components/dashboard/RecentSaleCard'
import SummaryCard from '../components/dashboard/SummaryCard'
import WeekSalesChart from '../components/dashboard/WeekSalesChart'
import Topbar from '../components/layout/Topbar'
import SectionTitle from '../components/common/SectionTitle'
import { formatCurrency } from '../utils/currency'
import { getBusinessHour } from '../utils/dates'
import { useAuth } from '../context/AuthContext'
import { usePacaData } from '../context/PacaDataContext'
import { calculateDashboardFinancials, calculateWeekSales } from '../utils/dashboardFinancials'
import { calculateBaleFinancials, getActiveBale, getBaleSales } from '../utils/baleFinancials'
import { getBusinessTerms } from '../utils/businessProfile'

const dashboardPeriods = [
  { id: 'today', label: 'Hoy', resultSuffix: 'de hoy', collectedSuffix: 'hoy' },
  { id: 'week', label: 'Esta semana', resultSuffix: 'de la semana', collectedSuffix: 'esta semana' },
  { id: 'month', label: 'Este mes', resultSuffix: 'del mes', collectedSuffix: 'este mes' },
]

function DashboardPage() {
  const { user } = useAuth()
  const { data, isLoading } = usePacaData()
  const [selectedPeriod, setSelectedPeriod] = useState('month')
  const [selectedBaleId, setSelectedBaleId] = useState('')
  const [currentHour, setCurrentHour] = useState(() => getBusinessHour())
  const firstName = getFirstName(user)
  const greeting = getGreeting(currentHour)
  const terms = getBusinessTerms(data.businessProfile)

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentHour(getBusinessHour()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    setSelectedPeriod(data.settings.dashboardPeriod)
  }, [data.settings.dashboardPeriod])

  const summary = {
    availablePieces: data.categories.reduce((total, category) => total + category.availablePieces, 0),
    damagedPieces: data.bales.filter((bale) => !bale.isArchived).reduce((total, bale) => total + bale.damagedPieces, 0),
  }
  const period = dashboardPeriods.find((item) => item.id === selectedPeriod)
  const financials = calculateDashboardFinancials(data, selectedPeriod, new Date(), selectedBaleId)
  const hasProfit = financials.netResult >= 0
  const activeBale = getActiveBale(data.bales, selectedBaleId)
  const automaticBale = getActiveBale(data.bales)
  const activeBales = data.bales.filter((bale) => !bale.isArchived)
  const baleSales = getBaleSales(data.sales, activeBale?.id)
  const baleFinancials = activeBale ? calculateBaleFinancials(activeBale) : null
  const kpiCards = {
    netResult: {
      icon: hasProfit ? TrendingUp : TriangleAlert,
      label: `${hasProfit ? 'Ganancia neta' : 'Pérdida neta'} ${period.resultSuffix}`,
      value: formatCurrency(Math.abs(financials.netResult)),
      detail: `Después de ${terms.inventoryUnitPluralLower}, delivery y gastos`, badge: 'Estimado', tone: hasProfit ? 'positive' : 'warning',
    },
    collected: {
      icon: CircleDollarSign, label: `Dinero cobrado ${period.collectedSuffix}`, value: formatCurrency(financials.collected),
      detail: financials.receivables > 0 ? `Por cobrar: ${formatCurrency(financials.receivables)}` : 'Sin saldos pendientes', badge: 'Cobros', tone: financials.receivables > 0 ? 'warning' : 'positive',
    },
    receivables: { icon: HandCoins, label: 'Dinero por cobrar', value: formatCurrency(financials.receivables), detail: financials.receivables > 0 ? 'Saldos pendientes de clientes' : 'Sin saldos pendientes', badge: 'Pendiente', tone: financials.receivables > 0 ? 'warning' : 'positive', to: '/clientes' },
    baleInvestment: { icon: WalletCards, label: `Inversión de esta ${terms.purchaseSingularLower}`, value: formatCurrency(financials.baleInvestment), detail: activeBale ? `${activeBale.code} · faltan ${formatCurrency(baleFinancials.investmentRemaining)}` : 'Sin registro activo', badge: 'Capital', tone: 'neutral', to: activeBale ? `/pacas?paca=${activeBale.id}` : '/pacas' },
    baleInvestmentRemaining: { icon: WalletCards, label: 'Inversión por recuperar', value: formatCurrency(baleFinancials?.investmentRemaining), detail: activeBale?.code ?? 'Sin registro activo', badge: 'Recuperar', tone: 'neutral', to: activeBale ? `/pacas?paca=${activeBale.id}` : '/pacas' },
    baleCollected: { icon: CircleDollarSign, label: `Cobrado de esta ${terms.purchaseSingularLower}`, value: formatCurrency(baleFinancials?.collected), detail: activeBale ? `${activeBale.code} · sin delivery` : 'Sin registro activo', badge: terms.purchaseSingular, tone: 'positive', to: activeBale ? `/pacas?paca=${activeBale.id}` : '/pacas' },
    inventoryValue: { icon: Boxes, label: 'Valor del inventario disponible', value: formatCurrency(financials.inventoryValue), detail: 'Valor estimado al costo', badge: 'Inventario', tone: 'neutral', to: '/inventario' },
    operatingExpenses: { icon: ReceiptText, label: `Gastos ${period.resultSuffix}`, value: formatCurrency(financials.operatingExpenses), detail: 'Gastos operativos registrados', badge: 'Gastos', tone: 'warning', to: '/gastos' },
    monthlyExpenseReserve: { icon: ReceiptText, label: 'Reserva mensual para gastos', value: formatCurrency(financials.monthlyExpenseReserve), detail: 'Presupuesto, no gasto duplicado', badge: 'Mensual', tone: 'neutral', to: '/gastos' },
    ordersTotal: { icon: TrendingUp, label: `Ventas registradas ${period.resultSuffix}`, value: formatCurrency(financials.ordersTotal), detail: 'Total facturado, cobrado o pendiente', badge: 'Ventas', tone: 'positive', to: '/ventas' },
    cashCollected: { icon: Banknote, label: `Efectivo cobrado ${period.collectedSuffix}`, value: formatCurrency(financials.cashCollected), detail: 'Pagos recibidos en efectivo', badge: 'Efectivo', tone: 'positive' },
    transferCollected: { icon: CircleDollarSign, label: `Transferencias ${period.collectedSuffix}`, value: formatCurrency(financials.transferCollected), detail: 'Pagos recibidos por transferencia', badge: 'Banco', tone: 'positive' },
    pendingDeliveries: { icon: Truck, label: 'Entregas pendientes', value: financials.pendingDeliveries, detail: 'Pedidos aún no entregados', badge: 'Delivery', tone: financials.pendingDeliveries > 0 ? 'warning' : 'positive', to: '/ventas' },
    availablePieces: { icon: PackageCheck, label: `${terms.inventoryUnitPlural} disponibles`, value: summary.availablePieces, detail: 'En existencia para vender', badge: 'Stock', tone: 'neutral', to: '/inventario' },
    damagedPieces: { icon: TriangleAlert, label: 'Daños registrados', value: summary.damagedPieces, detail: `${terms.inventoryUnitPlural} que requieren atención`, badge: 'Revisar', tone: 'warning', to: '/productos-danados' },
  }
  // La tarjeta protagonista ya muestra las ventas del período: no se repite abajo.
  const visibleKpis = data.settings.dashboardKpis.filter((id) => id !== 'ordersTotal').map((id) => kpiCards[id]).filter(Boolean).slice(0, 4)
  const week = calculateWeekSales(data.sales)
  const todayLabel = new Intl.DateTimeFormat('es-NI', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Managua' }).format(new Date())

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <Topbar eyebrow={todayLabel} title={`${greeting}${firstName ? `, ${firstName}` : ''}`} />
      <div className="page-content space-y-5 pb-4 pt-3 md:pb-8">
        <div role="group" aria-label="Período del resumen" className="grid grid-cols-3 rounded-full bg-cs-sunken p-1 md:max-w-md">
          {dashboardPeriods.map((item) => {
            const isSelected = item.id === selectedPeriod
            return (
              <button
                type="button"
                key={item.id}
                aria-pressed={isSelected}
                onClick={() => setSelectedPeriod(item.id)}
                className={`summary-card min-h-11 rounded-full px-2 text-[15px] font-bold transition ${isSelected ? 'bg-cs-surface text-cs-ink shadow-[0_1px_2px_rgba(11,27,58,0.1)]' : 'text-cs-muted hover:text-cs-ink'}`}
              >
                {item.label}
              </button>
            )
          })}
        </div>

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,0.8fr)] lg:items-start xl:gap-6">
          <div className="space-y-5">
            <section aria-labelledby="hero-title" className="rounded-3xl bg-cs-panel p-5 text-white sm:p-6">
              <div className="flex items-center justify-between gap-3">
                <h2 id="hero-title" className="text-xs font-bold uppercase tracking-[0.06em] text-cs-on-panel-muted">Vendiste {period.collectedSuffix}</h2>
                <span className="text-[13px] font-semibold text-cs-on-panel-muted">{financials.ordersCount} {financials.ordersCount === 1 ? 'venta' : 'ventas'}</span>
              </div>
              <p className="mt-2 text-[2.5rem] font-extrabold leading-[2.75rem] tracking-tight tabular-nums">{formatCurrency(financials.ordersTotal)}</p>
              <p className="mt-2 text-[13px] font-semibold text-cs-on-panel-muted">Cobraste {formatCurrency(financials.collected)} {period.collectedSuffix}{financials.receivables > 0 ? ` · Te deben ${formatCurrency(financials.receivables)}` : ''}</p>
            </section>

            <section aria-labelledby="summary-title">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 id="summary-title" className="text-[17px] font-bold">Tu resumen</h2>
                <span className="text-[13px] font-semibold text-cs-muted">{period.label}</span>
              </div>
              <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2">
                {visibleKpis.map((card) => <SummaryCard key={card.label} {...card} />)}
              </div>
            </section>

            <WeekSalesChart week={week} />
          </div>

          <div className="space-y-5">
            <section aria-labelledby="active-bale-title" key={activeBale?.id}>
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 id="active-bale-title" className="text-[17px] font-bold">{terms.purchaseSingular} actual</h2>
                <Link to="/pacas/nueva" className="summary-card inline-flex min-h-11 items-center gap-1.5 rounded-2xl bg-cs-accent-soft px-3.5 text-[13px] font-bold text-cs-on-accent-soft hover:bg-[#c8ebe9]"><Plus aria-hidden="true" size={16} strokeWidth={2.6} />Registrar {terms.purchaseSingularLower}</Link>
              </div>
              <div className="mb-3 rounded-3xl bg-cs-surface p-4 shadow-cs-card">
                <label className="block text-[13px] font-semibold text-cs-muted">{terms.purchaseSingular} para inversión y recuperación
                  <select value={activeBales.some((bale) => bale.id === selectedBaleId) ? selectedBaleId : ''} onChange={(event) => setSelectedBaleId(event.target.value)} className="auth-input mt-2 text-[15px]">
                    {activeBales.length > 0 && <option value="">Automática: {automaticBale?.code} · {automaticBale?.availablePieces > 0 ? 'más antigua con existencias' : 'sin existencias'}</option>}
                    {!activeBales.length && <option value="">Sin registros activos</option>}
                    {activeBales.map((bale) => <option key={bale.id} value={bale.id}>{bale.code} · {formatCurrency(bale.purchaseCost + bale.acquisitionTransport + bale.otherExpenses)}</option>)}
                  </select>
                </label>
                <details className="group mt-3">
                  <summary className="summary-card flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl text-[13px] font-bold text-cs-accent">
                    <Info aria-hidden="true" size={16} />¿Cómo se calculan estas cifras?
                  </summary>
                  <div className="space-y-2 pb-1 text-[13px] leading-5 text-cs-muted">
                    <p>Hoy, semana y mes filtran ganancia, ventas, cobros y gastos por fecha (semana desde el lunes, hora de Nicaragua). Existencias, valor del inventario, daños, saldos y entregas pendientes muestran el estado actual; inversión y recuperación, el acumulado del registro elegido. La reserva es un presupuesto mensual.</p>
                    <p>Los pedidos muestran todo el historial del registro elegido, sin filtro de fecha. En automática se sigue el más antiguo con existencias y, al agotarse, el siguiente; puedes seleccionar otro para consultar sus pedidos.</p>
                  </div>
                </details>
              </div>
              {activeBale ? <ActiveBaleCard bale={activeBale} /> : <p className="rounded-3xl bg-cs-surface p-5 text-[15px] font-semibold text-cs-muted shadow-cs-card">Aún no registraste: {terms.purchaseSingularLower}.</p>}
            </section>

            <section aria-labelledby="recent-sales-title">
              <SectionTitle title={`Pedidos de ${activeBale?.code ?? terms.purchaseSingularLower}`} linkTo={activeBale ? `/ventas?paca=${encodeURIComponent(activeBale.id)}` : '/ventas'} linkLabel="Ver todos" />
              <div className="mt-3 space-y-2.5">
                {baleSales.map((sale) => (
                  <RecentSaleCard key={sale.id} sale={sale} />
                ))}
                {!isLoading && baleSales.length === 0 && <p className="rounded-3xl bg-cs-surface p-5 text-[15px] font-semibold text-cs-muted shadow-cs-card">Este registro aún no tiene pedidos.</p>}
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  )
}

export default DashboardPage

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
