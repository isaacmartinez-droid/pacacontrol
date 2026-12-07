import { ArrowLeft, Eye, LoaderCircle, LogOut, RefreshCw, Timer } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { formatCurrency } from '../../../src/utils/currency'
import { useAdminData } from '../AdminDataContext'
import { endSupportSession, loadSupportSection } from '../supportApi'
import { deliveryStatusLabels, formatRemaining, formatSupportDay, isSessionEndedError, paymentStatusLabels, supportSections } from '../supportMode'
import { EmptyPanel, ErrorPanel, InfoItem, LoadingPanel, formatAdminDate } from '../components/AdminUi'

function SupportTable({ columns, rows, empty }) {
  if (!rows.length) return <EmptyPanel title="Sin registros" description={empty} />
  return (
    <div className="overflow-x-auto rounded-2xl bg-white shadow-soft ring-1 ring-slate-100">
      <table className="w-full min-w-[40rem] text-left text-sm">
        <thead className="bg-slate-50 text-xs font-extrabold uppercase tracking-wide text-slate-500">
          <tr>{columns.map((column) => <th key={column.label} scope="col" className={`px-4 py-3 ${column.align === 'right' ? 'text-right' : ''}`}>{column.label}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row, index) => (
            <tr key={row.id ?? index} className="align-top">
              {columns.map((column) => <td key={column.label} className={`px-4 py-3 font-semibold text-slate-800 ${column.align === 'right' ? 'text-right tabular-nums' : ''}`}>{column.render(row)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const money = (value) => formatCurrency(value)

function SummarySection({ data }) {
  const totals = data.totals ?? {}
  const business = data.business ?? {}
  return (
    <div className="space-y-5">
      <section className="rounded-2xl bg-white p-5 shadow-soft ring-1 ring-slate-100">
        <h2 className="text-lg font-extrabold text-slate-950">Datos del negocio</h2>
        {business.activity && <p className="mt-1 text-sm font-medium text-slate-600">{business.activity}</p>}
        <dl className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <InfoItem label="Configuración" value={business.onboardingStatus === 'completed' ? 'Completada' : `Pendiente (paso ${business.onboardingStep ?? '—'})`} />
          <InfoItem label="Compras activas" value={totals.activeBales} />
          <InfoItem label="Compras archivadas" value={totals.archivedBales} />
          <InfoItem label="Piezas disponibles" value={totals.availablePieces} />
          <InfoItem label="Ventas" value={totals.sales} />
          <InfoItem label="Total vendido" value={money(totals.salesTotal)} />
          <InfoItem label="Por cobrar" value={money(totals.receivables)} />
          <InfoItem label="Entregas pendientes" value={totals.pendingDeliveries} />
          <InfoItem label="Clientes" value={totals.customers} />
          <InfoItem label="Gastos registrados" value={money(totals.expensesTotal)} />
          <InfoItem label="Última venta" value={formatAdminDate(totals.lastSaleAt, 'Sin ventas')} />
        </dl>
      </section>
      <h3 className="text-sm font-extrabold uppercase tracking-wide text-slate-500">Cierres diarios recientes</h3>
      <SupportTable
        rows={data.daily ?? []}
        empty="El negocio todavía no tiene cierres diarios."
        columns={[
          { label: 'Día', render: (row) => formatSupportDay(row.summary_date) },
          { label: 'Ventas', align: 'right', render: (row) => money(row.sales_total) },
          { label: 'Gastos', align: 'right', render: (row) => money(row.expenses_total) },
          { label: 'Resultado', align: 'right', render: (row) => money(row.net_result) },
          { label: 'Por cobrar', align: 'right', render: (row) => money(row.pending_receivables) },
        ]}
      />
    </div>
  )
}

const sectionViews = {
  summary: (data) => <SummarySection data={data} />,
  bales: (rows) => <SupportTable rows={rows} empty="No hay compras registradas." columns={[
    { label: 'Código', render: (row) => <>{row.code}{row.archivedAt && <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">Archivada</span>}</> },
    { label: 'Fecha', render: (row) => formatSupportDay(row.purchaseDate) },
    { label: 'Recibidas', align: 'right', render: (row) => row.receivedPieces },
    { label: 'Vendidas', align: 'right', render: (row) => row.soldPieces },
    { label: 'Dañadas', align: 'right', render: (row) => row.damagedPieces },
    { label: 'Disponibles', align: 'right', render: (row) => row.availablePieces },
    { label: 'Inversión', align: 'right', render: (row) => money(row.totalInvestment) },
  ]} />,
  inventory: (rows) => <SupportTable rows={rows} empty="No hay categorías con inventario." columns={[
    { label: 'Categoría', render: (row) => row.name },
    { label: 'Recibidas', align: 'right', render: (row) => row.receivedPieces },
    { label: 'Vendidas', align: 'right', render: (row) => row.soldPieces },
    { label: 'Dañadas', align: 'right', render: (row) => row.damagedPieces },
    { label: 'Disponibles', align: 'right', render: (row) => row.availablePieces },
  ]} />,
  sales: (rows) => <SupportTable rows={rows} empty="No hay ventas registradas." columns={[
    { label: 'Fecha', render: (row) => formatAdminDate(row.soldAt) },
    { label: 'Cliente', render: (row) => row.customerName },
    { label: 'Detalle', render: (row) => row.items.map((item) => `${item.category} ×${item.quantity} a ${money(item.unitPrice)}`).join(' · ') || '—' },
    { label: 'Total', align: 'right', render: (row) => money(row.total) },
    { label: 'Saldo', align: 'right', render: (row) => money(row.balance) },
    { label: 'Pago', render: (row) => paymentStatusLabels[row.paymentStatus] ?? row.paymentStatus },
    { label: 'Entrega', render: (row) => deliveryStatusLabels[row.deliveryStatus] ?? row.deliveryStatus },
  ]} />,
  customers: (rows) => <SupportTable rows={rows} empty="No hay clientes registrados." columns={[
    { label: 'Cliente', render: (row) => <>{row.name}{row.isPriority && <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-800">Prioritario</span>}</> },
    { label: 'Teléfono', render: (row) => row.phone ?? '—' },
    { label: 'Compras', align: 'right', render: (row) => row.purchases },
    { label: 'Total comprado', align: 'right', render: (row) => money(row.totalSpent) },
    { label: 'Saldo pendiente', align: 'right', render: (row) => money(row.balance) },
  ]} />,
  expenses: (rows) => <SupportTable rows={rows} empty="No hay gastos registrados." columns={[
    { label: 'Fecha', render: (row) => formatSupportDay(row.date) },
    { label: 'Concepto', render: (row) => row.concept },
    { label: 'Categoría', render: (row) => row.category ?? '—' },
    { label: 'Compra', render: (row) => row.baleCode ?? '—' },
    { label: 'Medio', render: (row) => row.paymentMethod ?? '—' },
    { label: 'Monto', align: 'right', render: (row) => money(row.amount) },
  ]} />,
  cash: (rows) => <SupportTable rows={rows} empty="No hay arqueos de caja." columns={[
    { label: 'Periodo', render: (row) => `${formatSupportDay(row.startDate)} – ${formatSupportDay(row.endDate)}` },
    { label: 'Esperado', align: 'right', render: (row) => money(row.expectedAmount) },
    { label: 'Contado', align: 'right', render: (row) => money(row.countedAmount) },
    { label: 'Diferencia', align: 'right', render: (row) => money(row.difference) },
  ]} />,
  history: (rows) => <SupportTable rows={rows} empty="No hay movimientos en el historial." columns={[
    { label: 'Fecha', render: (row) => formatAdminDate(row.createdAt) },
    { label: 'Movimiento', render: (row) => row.description || row.action },
  ]} />,
}

function AdminSupportPage() {
  const { accountId, sessionId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const { customerAccounts } = useAdminData()
  const account = customerAccounts.find((item) => item.userId === accountId)
  const [section, setSection] = useState('summary')
  const [cache, setCache] = useState({})
  const [loadingSection, setLoadingSection] = useState('')
  const [error, setError] = useState('')
  const [expiresAt, setExpiresAt] = useState(location.state?.expiresAt ?? null)
  const [now, setNow] = useState(() => Date.now())
  const [ended, setEnded] = useState(false)
  const [isClosing, setIsClosing] = useState(false)
  const requestRef = useRef(0)

  const load = useCallback(async (nextSection) => {
    const request = ++requestRef.current
    setLoadingSection(nextSection)
    setError('')
    try {
      const result = await loadSupportSection(sessionId, nextSection)
      if (request !== requestRef.current) return
      setExpiresAt(result.expiresAt)
      setCache((current) => ({ ...current, [nextSection]: result.data }))
    } catch (nextError) {
      if (request !== requestRef.current) return
      if (isSessionEndedError(nextError)) setEnded(true)
      else setError(nextError?.message || 'No pudimos cargar esta sección.')
    } finally {
      if (request === requestRef.current) setLoadingSection('')
    }
  }, [sessionId])

  // Una sola consulta inicial: cada lectura queda en la auditoría, también
  // cuando React repite efectos en desarrollo.
  const initialLoadRef = useRef(false)
  useEffect(() => {
    if (initialLoadRef.current) return
    initialLoadRef.current = true
    load('summary')
  }, [load])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (expiresAt && now >= new Date(expiresAt).getTime()) setEnded(true)
  }, [expiresAt, now])

  function choose(nextSection) {
    setSection(nextSection)
    if (!(nextSection in cache)) load(nextSection)
  }

  async function close() {
    setIsClosing(true)
    try { await endSupportSession(sessionId) } catch { /* la sesión vence sola */ }
    navigate(`/cuentas/${accountId}`, { replace: true })
  }

  const backToAccount = () => navigate(`/cuentas/${accountId}`, { replace: true })
  const businessName = cache.summary?.business?.name || account?.displayName || 'Negocio'

  if (ended) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl bg-white p-6 text-center shadow-soft ring-1 ring-slate-100">
        <span className="mx-auto grid size-12 place-items-center rounded-xl bg-slate-100 text-slate-700"><Timer size={23} /></span>
        <h1 className="mt-4 text-xl font-extrabold text-slate-950">El modo soporte terminó</h1>
        <p className="mt-2 text-sm font-medium leading-6 text-slate-600">La sesión se cerró o venció. Para seguir revisando, abre una nueva desde el expediente con su motivo.</p>
        <button type="button" onClick={backToAccount} className="mt-6 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-950 px-5 text-sm font-extrabold text-white"><ArrowLeft size={18} />Volver al expediente</button>
      </div>
    )
  }

  const data = cache[section]
  return (
    <div className="space-y-5">
      <div className="sticky top-0 z-20 -mx-4 border-b border-amber-200 bg-amber-50 px-4 py-3 sm:mx-0 sm:rounded-2xl sm:border">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-900"><Eye size={20} /></span>
            <div className="min-w-0">
              <p className="text-xs font-extrabold uppercase tracking-wide text-amber-800">Modo soporte · Solo lectura</p>
              <h1 className="truncate text-lg font-extrabold text-slate-950">{businessName}</h1>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-sm font-extrabold tabular-nums text-amber-900 ring-1 ring-amber-200" aria-label="Tiempo restante">
              <Timer size={16} />{expiresAt ? formatRemaining(expiresAt, now) : '--:--'}
            </span>
            <button type="button" onClick={close} disabled={isClosing} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-slate-950 px-4 text-sm font-extrabold text-white disabled:opacity-60">
              {isClosing ? <LoaderCircle className="animate-spin" size={17} /> : <LogOut size={17} />}Cerrar soporte
            </button>
          </div>
        </div>
      </div>

      <nav aria-label="Secciones del negocio" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <div className="flex w-max gap-2">
          {supportSections.map((item) => (
            <button key={item.id} type="button" aria-pressed={section === item.id} onClick={() => choose(item.id)}
              className={`min-h-10 rounded-xl px-4 text-sm font-extrabold ${section === item.id ? 'bg-brand-950 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'}`}>
              {item.label}
            </button>
          ))}
        </div>
      </nav>

      {error ? <ErrorPanel message={error} onRetry={() => load(section)} />
        : loadingSection === section || data === undefined ? <LoadingPanel label="Consultando en solo lectura…" />
          : (
            <>
              {sectionViews[section](data)}
              <button type="button" onClick={() => load(section)} className="inline-flex min-h-10 items-center gap-2 rounded-xl px-3 text-sm font-extrabold text-brand-700 hover:bg-brand-50"><RefreshCw size={16} />Actualizar sección</button>
            </>
          )}
    </div>
  )
}

export default AdminSupportPage
