import { useState } from 'react'
import { Plus, Search, SlidersHorizontal } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import LoadMore from '../components/common/LoadMore'
import LoadNotice from '../components/common/LoadNotice'
import PageHeader from '../components/common/PageHeader'
import DownloadMenu from '../components/export/DownloadMenu'
import OrderCard, { getOrderSteps } from '../components/sales/OrderCard'
import { isApiConfigured } from '../lib/api'
import { fetchAllItems, fetchSales } from '../lib/apiResources'
import { usePacaData } from '../context/PacaDataContext'
import { getBusinessTerms } from '../utils/businessProfile'
import { useSaleActions } from '../hooks/useSaleActions'
import { useSalesData } from '../hooks/useSalesData'
import { friendlyErrorMessage } from '../utils/errorMessages'

// Filtros por lo que el vendedor necesita hacer con cada pedido.
const statusFilters = [
  { id: 'todos', label: 'Todos', match: () => true },
  { id: 'cobrar', label: 'Por cobrar', match: (sale) => sale.balance > 0 },
  { id: 'entregar', label: 'Por entregar', match: (sale) => sale.deliveryStatus !== 'delivered' },
  { id: 'entregados', label: 'Entregados', match: (sale) => sale.deliveryStatus === 'delivered' },
]

const normalize = (value = '') => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

function SalesPage() {
  const { data } = usePacaData()
  const { setDeliveryStatus, payBalance } = useSaleActions()
  const terms = getBusinessTerms(data.businessProfile)
  const [searchParams, setSearchParams] = useSearchParams()
  const [query, setQuery] = useState('')
  const selectedId = searchParams.get('venta')
  const showArchived = searchParams.get('archivo') === '1'
  const baleId = searchParams.get('paca')
  const statusId = statusFilters.some((filter) => filter.id === searchParams.get('estado')) ? searchParams.get('estado') : 'todos'
  const list = useSalesData({ baleId, archived: showArchived, selectedId })
  const { bales, sales: baseSales, selectedSale } = list
  const selectedBale = bales.find((bale) => bale.id === baleId)
  const statusFilter = statusFilters.find((filter) => filter.id === statusId)
  const visibleSales = baseSales
    .filter(statusFilter.match)
    .filter((sale) => !query.trim() || normalize(sale.customerName).includes(normalize(query.trim())))
  const salesPath = (archived = false) => {
    const params = new URLSearchParams()
    if (baleId) params.set('paca', baleId)
    if (archived) params.set('archivo', '1')
    return `/ventas${params.size ? `?${params}` : ''}`
  }
  const orderedSales = selectedSale
    ? [selectedSale, ...visibleSales.filter((sale) => sale.id !== selectedId)]
    : visibleSales
  const [updatingSaleId, setUpdatingSaleId] = useState('')
  const [showMoreFilters, setShowMoreFilters] = useState(() => Boolean(baleId || showArchived))
  const [statusError, setStatusError] = useState('')

  function setParam(key, value) {
    const params = new URLSearchParams(searchParams)
    if (value) params.set(key, value)
    else params.delete(key)
    setSearchParams(params, { replace: true })
  }

  const saleById = (saleId) => orderedSales.find((sale) => sale.id === saleId)

  async function handleAdvanceStatus(saleId, deliveryStatus) {
    setUpdatingSaleId(saleId)
    setStatusError('')
    try {
      await setDeliveryStatus(saleById(saleId), deliveryStatus)
    } catch (error) {
      setStatusError(friendlyErrorMessage(error, 'No fue posible actualizar el estado del pedido.'))
    } finally {
      setUpdatingSaleId('')
    }
  }

  async function handleConfirmPayment(saleId, paymentMethod) {
    setUpdatingSaleId(saleId)
    setStatusError('')
    try { await payBalance(saleById(saleId), paymentMethod) }
    catch (error) { setStatusError(friendlyErrorMessage(error, 'No fue posible actualizar el pago.')) }
    finally { setUpdatingSaleId('') }
  }

  const saleColumns = [
    { key: 'soldAt', label: 'Fecha', type: 'date' },
    { key: 'customerName', label: 'Cliente', value: (sale) => sale.customerName || 'Sin cliente' },
    { key: 'delivery', label: 'Entrega', value: (sale) => getOrderSteps(sale).find((step) => step.id === sale.deliveryStatus)?.status ?? '' },
    { key: 'total', label: 'Total', type: 'money', total: true },
    { key: 'paidAmount', label: 'Pagado', type: 'money', total: true },
    { key: 'balance', label: 'Saldo', type: 'money', total: true },
  ]
  // Todo lo que cumple el filtro, aunque la lista solo haya cargado una página.
  async function getReport() {
    const all = isApiConfigured ? await fetchAllItems(fetchSales, { baleId: baleId ?? '', archived: showArchived }) : baseSales
    const rows = all.filter(statusFilter.match).filter((sale) => !query.trim() || normalize(sale.customerName).includes(normalize(query.trim())))
    const filterLabel = [statusFilter.label, selectedBale?.code, showArchived && 'En archivo', query.trim() && `Búsqueda “${query.trim()}”`].filter(Boolean).join(' · ')
    return { title: 'Pedidos', fileBase: statusId === 'todos' ? 'pedidos' : `pedidos-${statusFilter.label}`, filterLabel, columns: saleColumns, rows }
  }

  const listTitle = baleId ? `Pedidos de ${selectedBale?.code ?? 'la compra seleccionada'}` : showArchived ? `Historial de ${terms.purchasePluralLower} en archivo` : `Pedidos de ${terms.purchasePluralLower} vigentes`

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Pedidos" eyebrow={`${baseSales.length} ${baseSales.length === 1 ? 'pedido' : 'pedidos'}`} actions={<DownloadMenu getReport={getReport} />} />
      <div className="page-content space-y-4 pb-5 pt-3 md:pb-8">
        <div className="flex gap-3">
          <label className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-2xl bg-cs-surface px-4 shadow-cs-card focus-within:ring-2 focus-within:ring-cs-focus">
            <Search aria-hidden="true" className="shrink-0 text-cs-muted" size={19} />
            <span className="sr-only">Buscar cliente</span>
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar cliente" className="min-h-11 min-w-0 flex-1 self-stretch bg-transparent text-[15px] font-medium outline-none placeholder:text-cs-muted" />
          </label>
          <Link to="/ventas/nueva" className="auth-primary hidden min-h-12 items-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover lg:inline-flex"><Plus aria-hidden="true" size={18} strokeWidth={2.6} />Nueva venta</Link>
        </div>

        <div role="group" aria-label="Filtrar por estado" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
          {statusFilters.map((filter) => {
            const count = baseSales.filter(filter.match).length
            const isActive = filter.id === statusId
            return (
              <button key={filter.id} type="button" aria-pressed={isActive} onClick={() => setParam('estado', filter.id === 'todos' ? '' : filter.id)} className={`summary-card inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-bold transition ${isActive ? 'bg-cs-ink text-white' : 'bg-cs-surface text-cs-ink ring-1 ring-cs-line hover:ring-cs-line-strong'}`}>
                {filter.label}<span className={`rounded-full px-1.5 text-xs tabular-nums ${isActive ? 'bg-white/20' : 'bg-cs-sunken text-cs-muted'}`}>{count}</span>
              </button>
            )
          })}
        </div>

        {/* Teléfono: compra y archivo detrás de "Más filtros" (abierto si alguno está activo). */}
        <button type="button" aria-expanded={showMoreFilters} aria-controls="more-order-filters" onClick={() => setShowMoreFilters((value) => !value)} className="summary-card inline-flex min-h-11 items-center gap-2 rounded-2xl px-3 text-sm font-bold text-cs-accent ring-1 ring-cs-line sm:hidden">
          <SlidersHorizontal aria-hidden="true" size={16} />{showMoreFilters ? 'Ocultar filtros' : 'Más filtros'}{(baleId || showArchived) && <span className="size-2 rounded-full bg-cs-accent" aria-label="(con filtro activo)" />}
        </button>
        <div id="more-order-filters" className={`${showMoreFilters ? 'grid' : 'hidden'} gap-3 sm:grid sm:grid-cols-[minmax(0,22rem)_auto] sm:items-end sm:justify-start`}>
          <label className="block text-[13px] font-semibold text-cs-muted">{terms.purchaseSingular} de los pedidos
            <select className="auth-input mt-1.5 text-[15px]" value={baleId ?? ''} onChange={(event) => {
              const params = new URLSearchParams(searchParams)
              params.delete('venta')
              if (event.target.value) params.set('paca', event.target.value)
              else params.delete('paca')
              const bale = bales.find((item) => item.id === event.target.value)
              if (bale) {
                if (bale.isArchived) params.set('archivo', '1')
                else params.delete('archivo')
              }
              setSearchParams(params)
            }}>
              <option value="">Todas las {terms.purchasePluralLower}</option>
              {baleId && !selectedBale && <option value={baleId}>Registro no disponible</option>}
              {bales.map((bale) => <option key={bale.id} value={bale.id}>{bale.code}{bale.isArchived ? ' · en archivo' : ''}</option>)}
            </select>
          </label>
          <nav className="grid grid-cols-2 rounded-full bg-cs-sunken p-1" aria-label="Archivo de pedidos">
            <Link to={salesPath()} aria-current={!showArchived ? 'page' : undefined} className={`summary-card flex min-h-10 items-center justify-center rounded-full px-4 text-sm font-bold ${!showArchived ? 'bg-cs-surface text-cs-ink shadow-[0_1px_2px_rgba(11,27,58,0.1)]' : 'text-cs-muted'}`}>Pedidos vigentes</Link>
            <Link to={salesPath(true)} aria-current={showArchived ? 'page' : undefined} className={`summary-card flex min-h-10 items-center justify-center rounded-full px-4 text-sm font-bold ${showArchived ? 'bg-cs-surface text-cs-ink shadow-[0_1px_2px_rgba(11,27,58,0.1)]' : 'text-cs-muted'}`}>{terms.purchasePlural} en archivo</Link>
          </nav>
        </div>

        <section aria-labelledby="sales-list-title">
          <h2 id="sales-list-title" className="mb-3 text-[17px] font-bold">{listTitle}</h2>
          {selectedSale && <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-cs-accent-soft p-4 text-sm font-semibold text-cs-on-accent-soft"><span>El pedido seleccionado aparece primero.</span><Link to={salesPath(showArchived)} className="font-bold underline underline-offset-2">Quitar selección</Link></div>}
          {statusError && <p role="alert" className="mb-3 rounded-2xl bg-cs-danger-soft px-4 py-3 text-sm font-semibold text-cs-danger">{statusError}</p>}
          {selectedId && !selectedSale && !list.isSelectedLoading && !list.error && <p className="mb-3 rounded-2xl bg-cs-surface p-4 text-sm text-cs-muted shadow-cs-card">El pedido seleccionado ya no está disponible. Estos son los demás pedidos.</p>}
          {(list.isLoading || list.error) && <LoadNotice error={list.error} onRetry={list.refetch} label="Cargando pedidos…" />}
          {list.isLoading || list.error ? null : !orderedSales.length ? (
            <p className="rounded-3xl bg-cs-surface p-5 text-[15px] font-semibold text-cs-muted shadow-cs-card">
              {query.trim() ? `Ningún pedido coincide con "${query.trim()}".` : statusId !== 'todos' ? `No hay pedidos ${statusFilter.label.toLowerCase()}.` : 'No hay pedidos en esta sección.'}
            </p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 md:gap-4 2xl:grid-cols-3">
              {orderedSales.map((sale) => (
                <OrderCard key={sale.id} sale={sale} highlighted={sale.id === selectedId} onAdvanceStatus={handleAdvanceStatus} onConfirmPayment={handleConfirmPayment} isUpdating={updatingSaleId === sale.id} />
              ))}
            </div>
          )}
          <LoadMore list={list} label="Cargar más pedidos" />
        </section>
      </div>
    </div>
  )
}

export default SalesPage
