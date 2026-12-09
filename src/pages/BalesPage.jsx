import { useState } from 'react'
import { Archive, ChevronDown, History, PackagePlus, Pencil, RotateCcw, TriangleAlert } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import LoadNotice from '../components/common/LoadNotice'
import DownloadMenu from '../components/export/DownloadMenu'
import { getApi, isApiConfigured } from '../lib/api'
import { fetchPurchases } from '../lib/apiResources'
import PageHeader from '../components/common/PageHeader'
import { usePacaData } from '../context/PacaDataContext'
import { usePurchaseScreen, useSavePurchase } from '../hooks/usePurchases'
import { SLOW_MOVING_DAYS, SLOW_MOVING_SOLD_RATIO, daysSince, soldRatio } from '../utils/dashboardAttention'
import { formatCurrency } from '../utils/currency'
import { formatShortDate } from '../utils/dates'
import { getPricingLevel } from '../utils/pricing'
import { getBusinessTerms, inventoryQuantityLabel } from '../utils/businessProfile'
import { friendlyErrorMessage } from '../utils/errorMessages'

const signedMoney = (value) => `${value < 0 ? '−' : ''}${formatCurrency(Math.abs(value))}`
const percentValue = (ratio) => Math.round(Math.max(0, Math.min(1, ratio)) * 100)
// Espacio que no se separa: "3 %" nunca queda partido entre líneas.
const percent = (ratio) => `${percentValue(ratio)} %`
const barWidth = (ratio) => `${percentValue(ratio)}%`

export default function BalesPage() {
  const { data } = usePacaData()
  const { archiveBale } = useSavePurchase()
  const [params, setParams] = useSearchParams()
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const terms = getBusinessTerms(data.businessProfile)
  const { bale, bales, archived, inventory, otherExpenseItems, finances, counts, isLoading, error, refetch } = usePurchaseScreen({ selectedId: params.get('paca'), showArchived: params.get('archivo') === '1' })
  const activeCount = counts.active
  const archivedCount = counts.archived

  async function changeArchive() {
    if (!window.confirm(bale.isArchived ? `¿Reactivar ${terms.purchaseSingularLower}? Su inventario volverá a estar disponible.` : `¿Archivar ${terms.purchaseSingularLower}? Su inventario dejará de estar disponible. Se conservarán ventas, pagos, gastos e historial.`)) return
    setSaving(true)
    setMessage('')
    try {
      await archiveBale(bale.id, !bale.isArchived)
      setParams(bale.isArchived ? { paca: bale.id } : {})
    } catch (error) { setMessage(friendlyErrorMessage(error, 'No fue posible cambiar el estado del registro.')) }
    finally { setSaving(false) }
  }

  const purchaseColumns = [
    { key: 'code', label: terms.purchaseSingular },
    { key: 'purchaseDate', label: 'Fecha', type: 'date' },
    { key: 'investment', label: 'Inversión', type: 'money', total: true, value: (row) => (row.purchaseCost ?? 0) + (row.acquisitionTransport ?? 0) + (row.otherExpenses ?? 0) },
    { key: 'purchaseCost', label: 'Costo', type: 'money', pdf: false, total: true },
    { key: 'acquisitionTransport', label: 'Transporte', type: 'money', pdf: false, total: true },
    { key: 'otherExpenses', label: 'Otros gastos', type: 'money', pdf: false, total: true },
    { key: 'receivedPieces', label: 'Recibidas', type: 'number', total: true },
    { key: 'soldPieces', label: 'Vendidas', type: 'number', total: true },
    { key: 'availablePieces', label: 'Disponibles', type: 'number', total: true },
    { key: 'currentRevenue', label: 'Vendido', type: 'money', total: true },
  ]
  // Todas las compras de la pestaña (vigentes o en archivo).
  async function getReport() {
    const all = isApiConfigured ? await fetchPurchases(await getApi()) : data.bales
    return {
      title: terms.purchasePlural, fileBase: archived ? `${terms.purchasePlural}-en-archivo` : terms.purchasePlural,
      filterLabel: archived ? 'En archivo' : 'Vigentes', columns: purchaseColumns,
      rows: all.filter((item) => Boolean(item.isArchived) === archived).sort((a, b) => String(b.purchaseDate).localeCompare(String(a.purchaseDate))),
    }
  }

  const days = bale ? daysSince(bale.purchaseDate) : 0
  const sold = bale ? soldRatio(bale) : 0
  const recovered = finances && finances.investment > 0 ? finances.collected / finances.investment : 0
  const isUnits = bale?.purchaseMode === 'units'
  const isSlow = bale && !bale.isArchived && bale.availablePieces > 0 && days >= SLOW_MOVING_DAYS && sold < SLOW_MOVING_SOLD_RATIO

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title={terms.purchasePlural} eyebrow={`${activeCount} ${activeCount === 1 ? 'vigente' : 'vigentes'}`} actions={<DownloadMenu getReport={getReport} />} />
      <div className="page-content max-w-5xl space-y-4 pb-5 pt-3 md:pb-8">
        <div className="flex items-center gap-2 sm:gap-3">
          <Link to="/pacas/nueva" className="auth-primary inline-flex min-h-12 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-cs-accent px-4 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover sm:flex-none sm:px-5"><PackagePlus aria-hidden="true" size={19} />Registrar {terms.purchaseSingularLower}</Link>
          <Link to="/historial" className="summary-card inline-flex min-h-12 items-center gap-2 whitespace-nowrap rounded-2xl px-4 text-sm font-bold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft"><History aria-hidden="true" size={17} />Historial<span className="hidden sm:inline"> de cambios</span></Link>
        </div>

        <nav className="grid grid-cols-2 rounded-full bg-cs-sunken p-1 sm:w-fit" aria-label={`Estado de ${terms.purchasePluralLower}`}>
          <Link to="/pacas" aria-current={!archived ? 'page' : undefined} className={segmentClass(!archived)}>Vigentes ({activeCount})</Link>
          <Link to="/pacas?archivo=1" aria-current={archived ? 'page' : undefined} className={segmentClass(archived)}>En archivo ({archivedCount})</Link>
        </nav>

        {message && <p role="alert" className="rounded-2xl bg-cs-danger-soft p-4 text-sm font-semibold text-cs-danger">{message}</p>}

        {error ? <LoadNotice error={error} onRetry={refetch} /> : !bale ? (
          <p className="rounded-3xl bg-cs-surface p-5 text-[15px] font-semibold text-cs-muted shadow-cs-card">{isLoading ? `Cargando ${terms.purchasePluralLower}…` : archived ? `No hay registros en el archivo de ${terms.purchasePluralLower}.` : `No hay ${terms.purchasePluralLower} vigentes. Registra una nueva o reactiva una desde En archivo.`}</p>
        ) : (
          <>
            {/* Selector visual: una tarjeta por compra con su avance de venta. */}
            <ul aria-label={`Elegir ${terms.purchaseSingularLower}`} className="-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
              {bales.map((item) => {
                const isSelected = item.id === bale.id
                const ratio = soldRatio(item)
                return (
                  <li key={item.id} className="snap-start">
                    <Link to={`/pacas?paca=${encodeURIComponent(item.id)}${archived ? '&archivo=1' : ''}`} aria-current={isSelected ? 'true' : undefined} className={`summary-card flex w-36 flex-col gap-1.5 rounded-2xl p-3 ${isSelected ? 'bg-cs-ink text-white' : 'bg-cs-surface text-cs-ink shadow-cs-card'}`}>
                      <span className="text-[15px] font-extrabold">{item.code}</span>
                      <span className={`text-xs ${isSelected ? 'text-white/70' : 'text-cs-muted'}`}>{percent(ratio)} vendido</span>
                      <span className={`h-1.5 overflow-hidden rounded-full ${isSelected ? 'bg-white/20' : 'bg-cs-sunken'}`}><span className="block h-full rounded-full bg-cs-accent" style={{ width: barWidth(ratio) }} /></span>
                    </Link>
                  </li>
                )
              })}
            </ul>

            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.8fr)] lg:items-start">
              <div className="space-y-4">
                <article className="rounded-3xl bg-cs-panel p-5 text-white">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-2xl font-extrabold">{bale.code}</h2>
                      <p className="mt-1 text-[13px] text-cs-on-panel-muted">{formatShortDate(bale.purchaseDate)} · lleva {days} {days === 1 ? 'día' : 'días'} · {bale.status}</p>
                    </div>
                    {!bale.isArchived && <Link to={'/pacas/' + bale.id + '/editar'} className="inline-flex min-h-11 items-center gap-2 rounded-2xl bg-white px-4 text-sm font-bold text-cs-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#9cc3ff]"><Pencil aria-hidden="true" size={15} />Editar {terms.purchaseSingularLower}</Link>}
                  </div>
                  <dl className="mt-5 grid grid-cols-3 gap-px overflow-hidden rounded-2xl bg-white/10 text-center">
                    {[['Invertí', finances.investment], ['Recuperé', finances.collected], ['Me falta', finances.investmentRemaining]].map(([label, value]) => (
                      <div key={label} className="bg-cs-panel/60 px-2 py-3">
                        <dt className="text-xs font-semibold text-cs-on-panel-muted">{label}</dt>
                        <dd className="mt-0.5 truncate text-base font-extrabold tabular-nums sm:text-lg">{formatCurrency(value)}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="mt-4">
                    <div className="mb-1.5 flex justify-between text-[13px] font-semibold text-cs-on-panel-muted"><span>Inversión recuperada</span><span className="text-white">{percent(recovered)}</span></div>
                    <div className="h-2 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-cs-accent" style={{ width: barWidth(recovered) }} /></div>
                  </div>
                </article>

                {bale.isArchived && <p className="rounded-2xl bg-cs-sunken p-4 text-sm text-cs-muted">En archivo desde {formatShortDate(bale.archivedAt)}. Su inventario no se ofrece en ventas nuevas. {bale.archivedReason}</p>}
                {isSlow && <p className="flex gap-2 rounded-2xl bg-amber-50 p-4 text-sm font-semibold text-amber-900"><TriangleAlert aria-hidden="true" className="mt-0.5 shrink-0" size={18} />Se mueve lento: lleva {days} días y vendió {percent(sold)}. Considera una promoción o revisar sus precios.</p>}

                <section aria-labelledby="bale-pieces-title" className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
                  <div className="flex items-baseline justify-between gap-3">
                    <h3 id="bale-pieces-title" className="text-[17px] font-bold">Venta de {terms.inventoryUnitPluralLower}</h3>
                    <span className="text-[15px] font-extrabold text-cs-accent">{percent(sold)} vendido</span>
                  </div>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-cs-sunken"><div className="h-full rounded-full bg-cs-accent" style={{ width: barWidth(sold) }} /></div>
                  <div className="mt-4 grid grid-cols-4 gap-2 text-center">
                    {[['Recibidas', bale.receivedPieces], ['Vendidas', bale.soldPieces], ['Disponibles', bale.availablePieces], ['Con daños', bale.damagedPieces]].map(([label, count]) => <div key={label}><b className={`block text-xl font-extrabold tabular-nums ${label === 'Con daños' && count > 0 ? 'text-amber-800' : ''}`}>{count}</b><span className="text-xs text-cs-muted">{label}</span></div>)}
                  </div>
                </section>

                <section aria-labelledby="bale-result-title" className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
                  <h3 id="bale-result-title" className="text-[17px] font-bold">Resultado</h3>
                  <dl className="mt-3 space-y-2.5 text-[15px]">
                    {/* Con piezas por vender, un número negativo es inversión aún no recuperada, no una pérdida. */}
                    {bale.availablePieces <= 0
                      ? <Row label="Resultado final" value={`${finances.result >= 0 ? 'Ganancia' : 'Pérdida'} ${signedMoney(finances.result)}`} tone={finances.result < 0 ? 'danger' : 'success'} />
                      : <Row label="Hasta hoy (ventas − inversión)" value={signedMoney(finances.result)} tone={finances.result >= 0 ? 'success' : undefined} />}
                    {bale.availablePieces > 0 && finances.result < 0 && <p className="-mt-1 text-[13px] text-cs-muted">Aún te quedan {bale.availablePieces} {inventoryQuantityLabel(bale.availablePieces, terms)} por vender.</p>}
                    <Row label="Si vendes todo al precio sugerido" value={signedMoney(finances.projectedProfit)} tone={finances.projectedProfit < 0 ? 'danger' : undefined} />
                    <Row label="Ganancia deseada" value={formatCurrency(bale.targetProfitAmount)} />
                    <Row label="Falta vender para la meta" value={formatCurrency(finances.targetRemaining)} />
                    {bale.availablePieces > 0 && <Row label={`Precio promedio necesario por ${terms.inventoryUnitSingularLower}`} value={formatCurrency(finances.requiredAveragePrice)} />}
                  </dl>
                  <details className="group mt-3 border-t border-cs-line pt-2">
                    <summary className="summary-card flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-xl text-[13px] font-bold text-cs-accent"><ChevronDown aria-hidden="true" className="transition group-open:rotate-180" size={16} />Ver más cifras</summary>
                    <dl className="space-y-2 pb-1 text-[13px]">
                      <Row small label={`Ventas registradas de ${terms.inventoryUnitPluralLower}`} value={formatCurrency(finances.revenue)} />
                      <Row small label={`Cobrado de ${terms.inventoryUnitPluralLower}`} value={formatCurrency(finances.collected)} />
                      <Row small label={`Por cobrar de ${terms.inventoryUnitPluralLower}`} value={formatCurrency(finances.pending)} />
                      <Row small label={`Gastos operativos asignados a esta ${terms.purchaseSingularLower}`} value={formatCurrency(finances.operatingExpenses)} />
                      <Row small label="Resultado de caja (cobrado menos inversión y gastos)" value={signedMoney(finances.cashResult)} tone={finances.cashResult < 0 ? 'danger' : undefined} />
                      <Row small label="Meta: inversión + gastos + ganancia" value={formatCurrency(finances.target)} />
                    </dl>
                    <p className="mt-2 text-xs leading-5 text-cs-muted">Los cobros de pedidos con varias compras se reparten en proporción entre productos y delivery. No es el efectivo físico: incluye transferencias. Los gastos generales se descuentan en el resumen mensual.</p>
                  </details>
                </section>
              </div>

              <div className="space-y-4">
                <section aria-labelledby="bale-costs-title" className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
                  <h3 id="bale-costs-title" className="text-[17px] font-bold">Costos de la {terms.purchaseSingularLower}</h3>
                  <dl className="mt-2 divide-y divide-cs-line text-[15px]">
                    <div className="py-2.5"><Row label="Costo de compra" value={formatCurrency(bale.purchaseCost)} /></div>
                    <div className="py-2.5"><Row label="Transporte" value={formatCurrency(bale.acquisitionTransport)} /></div>
                    <OtherExpenseDetails total={bale.otherExpenses} items={otherExpenseItems} />
                    <div className="py-2.5"><Row label="Inversión total" value={formatCurrency(finances.investment)} strong /></div>
                  </dl>
                </section>

                {isUnits ? (
                <section aria-labelledby="bale-products-title" className="rounded-3xl bg-cs-surface shadow-cs-card">
                  <h3 id="bale-products-title" className="px-4 pt-4 text-[17px] font-bold sm:px-5 sm:pt-5">Productos de la compra</h3>
                  <ul className="mt-2 divide-y divide-cs-line">
                    {inventory.map((item) => (
                      <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
                        <span className="min-w-0"><b className="block truncate text-[15px]">{item.productName || item.categoryName} · {[item.variantValue1, item.variantValue2].filter(Boolean).join(' · ') || 'Única'}</b><span className="text-[13px] text-cs-muted tabular-nums">{item.receivedPieces} × {formatCurrency(item.unitCost)} · con gastos {formatCurrency(item.landedUnitCost)} c/u</span><span className="block text-[13px] text-cs-muted tabular-nums">Quedan {item.availablePieces}{item.soldPieces ? ` · vendidas ${item.soldPieces}` : ''}{item.damagedPieces ? ` · dañadas ${item.damagedPieces}` : ''}</span></span>
                        <b className="shrink-0 text-lg tabular-nums text-cs-accent">{formatCurrency(item.recommendedUnitPrice)}</b>
                      </li>
                    ))}
                  </ul>
                </section>
                ) : (
                <section aria-labelledby="bale-prices-title" className="rounded-3xl bg-cs-surface shadow-cs-card">
                  <h3 id="bale-prices-title" className="px-4 pt-4 text-[17px] font-bold sm:px-5 sm:pt-5">Precios por categoría</h3>
                  <ul className="mt-2 divide-y divide-cs-line">
                    {inventory.map((item) => (
                      <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
                        <span className="min-w-0"><b className="block truncate text-[15px]">{item.categoryName}</b><span className="text-[13px] text-cs-muted">{getPricingLevel(item.priceLevel).label} · {item.availablePieces} {inventoryQuantityLabel(item.availablePieces, terms)} {bale.isArchived ? '(inactivas)' : 'disponibles'}</span></span>
                        <b className="shrink-0 text-lg tabular-nums text-cs-accent">{formatCurrency(item.recommendedUnitPrice)}</b>
                      </li>
                    ))}
                  </ul>
                </section>
                )}

                <button type="button" onClick={changeArchive} disabled={saving} className="summary-card inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-cs-surface px-5 text-sm font-bold text-cs-ink ring-1 ring-cs-line-strong hover:bg-cs-sunken disabled:opacity-50">{bale.isArchived ? <RotateCcw aria-hidden="true" size={18} /> : <Archive aria-hidden="true" size={18} />}{saving ? 'Procesando…' : bale.isArchived ? `Reactivar ${terms.purchaseSingularLower}` : `Archivar ${terms.purchaseSingularLower} y conservar historial`}</button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function segmentClass(selected) {
  return `summary-card flex min-h-10 items-center justify-center rounded-full px-4 text-sm font-bold ${selected ? 'bg-cs-surface text-cs-ink shadow-[0_1px_2px_rgba(11,27,58,0.1)]' : 'text-cs-muted'}`
}

function Row({ label, value, tone, strong = false, small = false }) {
  const toneClass = tone === 'danger' ? 'text-cs-danger' : tone === 'success' ? 'text-cs-success' : ''
  return <div className="flex items-baseline justify-between gap-4"><dt className="text-cs-muted">{label}</dt><dd className={`shrink-0 text-right tabular-nums ${small ? 'font-semibold' : 'font-extrabold'} ${strong ? 'text-cs-ink' : ''} ${toneClass}`}>{value}</dd></div>
}

function OtherExpenseDetails({ total, items }) {
  return (
    <div className="py-2.5">
      <details className="group">
        <summary className="summary-card flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl">
          <span className="flex items-center gap-1.5 text-cs-muted">Otros gastos de compra <ChevronDown aria-hidden="true" className="text-cs-accent transition group-open:rotate-180" size={16} /></span>
          <b className="tabular-nums">{formatCurrency(total)}</b>
        </summary>
        <div className="mt-2 rounded-2xl bg-cs-sunken p-3">
          {items.length > 0 ? <>
            <ul className="space-y-2">{items.map((item) => <li key={item.id} className="flex items-start justify-between gap-3 text-sm"><span>{item.concept}</span><b className="shrink-0 tabular-nums">{formatCurrency(item.amount)}</b></li>)}</ul>
            <p className="mt-3 flex justify-between gap-3 border-t border-cs-line pt-3 text-sm font-extrabold"><span>Total</span><span className="tabular-nums">{formatCurrency(total)}</span></p>
          </> : total > 0 ? <p className="text-sm text-amber-900"><b>Detalle anterior no desglosado.</b> Esta compra guardó únicamente el total; el sistema no inventará conceptos.</p> : <p className="text-sm text-cs-muted">Esta compra no tiene otros gastos.</p>}
        </div>
      </details>
    </div>
  )
}
