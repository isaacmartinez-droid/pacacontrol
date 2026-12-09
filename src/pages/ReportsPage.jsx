import { CalendarDays, ChevronRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import FitAmount from '../components/common/FitAmount'
import PageHeader from '../components/common/PageHeader'
import DownloadMenu from '../components/export/DownloadMenu'
import { usePacaData } from '../context/PacaDataContext'
import { calculateBaleFinancials } from '../utils/baleFinancials'
import { getSoldPercentage } from '../utils/calculations'
import { formatCurrency } from '../utils/currency'
import { formatShortDate } from '../utils/dates'
import { getBusinessTerms, inventoryQuantityLabel } from '../utils/businessProfile'

const signedMoney = (value) => `${value < 0 ? '−' : value > 0 ? '+' : ''}${formatCurrency(Math.abs(value))}`

function ReportsPage() {
  const { data } = usePacaData()
  const terms = getBusinessTerms(data.businessProfile)
  const summary = data.dailySummaries[0]
  const activeBales = data.bales.filter((bale) => !bale.isArchived)
  const resultOf = (bale) => calculateBaleFinancials(bale, data.baleInventory.filter((item) => item.baleId === bale.id), data.expenses).result
  const getReport = async () => ({
    title: 'Reportes', fileBase: 'reportes',
    filterLabel: `Cómo va cada ${terms.purchaseSingularLower} vigente`,
    columns: [
      { key: 'code', label: terms.purchaseSingular },
      { key: 'purchaseDate', label: 'Fecha', type: 'date' },
      { key: 'sold', label: '% vendido', type: 'number', value: (bale) => Math.round(getSoldPercentage(bale)) },
      { key: 'availablePieces', label: 'Disponibles', type: 'number', total: true },
      { key: 'result', label: 'Resultado', type: 'money', total: true, value: resultOf },
    ],
    rows: activeBales,
    summary: summary ? [
      [`Último cierre (${formatShortDate(`${summary.date}T12:00:00Z`)})`, ''],
      ['Vendido', formatCurrency(summary.ordersTotal)],
      ['Cobrado', formatCurrency(summary.salesTotal)],
      ['Costo de lo vendido', formatCurrency(summary.estimatedCost)],
      ['Gastos del día', formatCurrency(summary.expensesTotal)],
      ['Pendiente de cobro (acumulado)', formatCurrency(summary.pendingReceivables)],
      ['Resultado neto', signedMoney(summary.netResult), true],
    ] : [],
  })

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Reportes" backTo="/mas" actions={<DownloadMenu getReport={getReport} />} />
      <div className="page-content grid items-start gap-4 pb-5 pt-3 md:pb-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:gap-6">
        <DailySummary summary={summary} terms={terms} />

        <section aria-labelledby="bales-report-title" className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
          <h2 id="bales-report-title" className="text-[17px] font-bold">Cómo va cada {terms.purchaseSingularLower}</h2>
          <p className="mt-1 text-[13px] leading-5 text-cs-muted">Ventas menos inversión y gastos asignados. Mientras queden {terms.inventoryUnitPluralLower} por vender, un número negativo es inversión que aún no recuperas.</p>
          {activeBales.length === 0 ? (
            <p className="mt-3 rounded-2xl bg-cs-sunken p-4 text-[15px] text-cs-muted">Registra una {terms.purchaseSingularLower} para ver cómo rinde.</p>
          ) : (
            <ul className="mt-3 divide-y divide-cs-line">
              {activeBales.map((bale) => {
                const inventory = data.baleInventory.filter((item) => item.baleId === bale.id)
                const { result } = calculateBaleFinancials(bale, inventory, data.expenses)
                const soldOut = bale.availablePieces <= 0
                const sold = Math.round(getSoldPercentage(bale))
                return (
                  <li key={bale.id}>
                    <Link to={`/pacas?paca=${encodeURIComponent(bale.id)}`} className="summary-card grid grid-cols-[minmax(0,1fr)_auto_1rem] items-center gap-3 rounded-xl py-3">
                      <span className="min-w-0">
                        <b className="block text-[15px]">{bale.code}</b>
                        <span className="block text-[13px] text-cs-muted">{sold}&nbsp;% vendido{soldOut ? '' : ` · quedan ${bale.availablePieces} ${inventoryQuantityLabel(bale.availablePieces, terms)}`}</span>
                      </span>
                      <span className="text-right">
                        <span className="block text-xs text-cs-muted">{soldOut ? 'Resultado final' : 'Hasta hoy'}</span>
                        <b className={`block text-[15px] tabular-nums ${result >= 0 ? 'text-cs-success' : soldOut ? 'text-cs-danger' : ''}`}>{signedMoney(result)}</b>
                      </span>
                      <ChevronRight aria-hidden="true" className="text-cs-line-strong" size={16} />
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}

function DailySummary({ summary, terms }) {
  if (!summary) {
    return (
      <section className="flex items-start gap-3 rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-cs-accent-soft text-cs-on-accent-soft"><CalendarDays aria-hidden="true" size={21} /></span>
        <div>
          <h2 className="text-[17px] font-bold">Cierre diario</h2>
          <p className="mt-1 text-[15px] leading-6 text-cs-muted">El primer cierre aparecerá al terminar el día. Incluye el costo estimado de lo vendido, no el costo completo de una {terms.purchaseSingularLower}.</p>
        </div>
      </section>
    )
  }
  const payments = [['Efectivo', summary.cashTotal], ['Transferencia', summary.transferTotal], ['Tarjeta', summary.cardTotal], ['Otros', summary.otherTotal]].filter(([, value]) => value > 0)
  return (
    <section aria-labelledby="daily-title" className="space-y-4">
      <div className="rounded-3xl bg-cs-panel p-5 text-white sm:p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="daily-title" className="text-xs font-bold uppercase tracking-[0.06em] text-cs-on-panel-muted">Último cierre · {formatShortDate(`${summary.date}T12:00:00Z`)}</h2>
          <span className="text-xs text-cs-on-panel-muted">Se genera solo cada día</span>
        </div>
        <p className="mt-2 text-[13px] font-semibold text-cs-on-panel-muted">Resultado neto</p>
        <FitAmount as="p" minSize={20} className="text-[2.5rem] font-extrabold leading-[2.75rem] tracking-tight tabular-nums">{signedMoney(summary.netResult)}</FitAmount>
        <p className="mt-1 text-[13px] text-cs-on-panel-muted">Después del costo de lo vendido, delivery y gastos del día</p>
        <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-2xl bg-white/10">
          <PanelStat label="Vendido" value={formatCurrency(summary.ordersTotal)} detail={`${summary.piecesSold} ${inventoryQuantityLabel(summary.piecesSold, terms)}`} />
          <PanelStat label="Cobrado" value={formatCurrency(summary.salesTotal)} detail="Dinero recibido" />
        </dl>
      </div>
      <div className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
        <h3 className="text-[15px] font-bold">Detalle del día</h3>
        <dl className="mt-3 space-y-2 text-[15px]">
          <Row label="Pendiente de cobro (acumulado)" value={formatCurrency(summary.pendingReceivables)} tone={summary.pendingReceivables > 0 ? 'text-amber-800' : ''} />
          <Row label="Costo de lo vendido" value={formatCurrency(summary.estimatedCost)} />
          <Row label="Delivery cobrado" value={formatCurrency(summary.deliveryChargeTotal)} />
          <Row label="Costo de deliveries" value={formatCurrency(summary.deliveryCostTotal)} />
          <Row label="Gastos del día" value={formatCurrency(summary.expensesTotal)} />
          <Row label="Ganancia antes de gastos generales" value={formatCurrency(summary.estimatedProfit)} />
        </dl>
        <h3 className="mt-4 text-[15px] font-bold">Cobros por método</h3>
        {payments.length
          ? <dl className="mt-2 space-y-2 text-[15px]">{payments.map(([label, value]) => <Row key={label} label={label} value={formatCurrency(value)} />)}</dl>
          : <p className="mt-2 text-[15px] text-cs-muted">No hubo cobros registrados.</p>}
      </div>
    </section>
  )
}

function PanelStat({ label, value, detail }) {
  return (
    <div className="min-w-0 bg-cs-panel/60 px-4 py-3">
      <dt className="text-xs font-semibold text-cs-on-panel-muted">{label}</dt>
      <FitAmount as="dd" className="mt-0.5 text-lg font-extrabold leading-7 tabular-nums">{value}</FitAmount>
      <dd className="text-xs text-cs-on-panel-muted">{detail}</dd>
    </div>
  )
}

function Row({ label, value, tone = '' }) {
  return <div className="flex justify-between gap-4"><dt className="text-cs-muted">{label}</dt><dd className={`text-right font-bold tabular-nums ${tone}`}>{value}</dd></div>
}

export default ReportsPage
