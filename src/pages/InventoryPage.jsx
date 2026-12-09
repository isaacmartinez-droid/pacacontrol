import { useState } from 'react'
import { Search, TriangleAlert } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import FitAmount from '../components/common/FitAmount'
import LoadNotice from '../components/common/LoadNotice'
import DownloadMenu from '../components/export/DownloadMenu'
import PageHeader from '../components/common/PageHeader'
import { usePacaData } from '../context/PacaDataContext'
import { useInventoryData } from '../hooks/useInventoryData'
import { formatCurrency } from '../utils/currency'
import { getPricingLevel } from '../utils/pricing'
import { getBusinessTerms, inventoryQuantityLabel } from '../utils/businessProfile'

function InventoryPage() {
  const { data } = usePacaData()
  const terms = getBusinessTerms(data.businessProfile)
  const [searchParams] = useSearchParams()
  const selectedId = searchParams.get('categoria')
  const [query, setQuery] = useState('')
  const { categories, baleInventory, isReady, error, refetch } = useInventoryData()
  const purchaseDateOf = new Map(data.bales.map((bale) => [bale.id, bale.purchaseDate]))
  const activeInventory = baleInventory.filter((inventory) => inventory.isActive !== false && inventory.availablePieces > 0)
  // Una categoría creada sin inventario no trae cantidad: cuenta como 0.
  const available = (category) => Number(category.availablePieces) || 0
  const totalPieces = categories.reduce((total, category) => total + available(category), 0)
  const suggestedValue = activeInventory.reduce((total, inventory) => total + inventory.availablePieces * (Number(inventory.recommendedUnitPrice) || 0), 0)
  const normalizedQuery = query.trim().toLocaleLowerCase('es')
  const visibleCategories = categories
    .filter((category) => !selectedId || category.id === selectedId)
    .filter((category) => !normalizedQuery || category.name.toLocaleLowerCase('es').includes(normalizedQuery))
    // Primero lo que hay para vender (más piezas arriba); lo agotado al final.
    .sort((a, b) => available(b) - available(a))
  const inStockCount = categories.filter((category) => available(category) > 0).length
  const categoryName = new Map(categories.map((category) => [category.id, category.name]))
  const baleCode = new Map(data.bales.map((bale) => [bale.id, bale.code]))
  const inventoryColumns = [
    { key: 'category', label: 'Categoría', value: (row) => categoryName.get(row.categoryId) ?? '' },
    { key: 'product', label: 'Producto', value: (row) => [row.productName, row.variantValue1, row.variantValue2].filter(Boolean).join(' · ') },
    { key: 'bale', label: terms.purchaseSingular, value: (row) => baleCode.get(row.baleId) ?? '' },
    { key: 'availablePieces', label: 'Disponibles', type: 'number', total: true },
    { key: 'recommendedUnitPrice', label: 'Precio sugerido', type: 'money' },
    { key: 'value', label: 'Valor', type: 'money', total: true, value: (row) => row.availablePieces * (Number(row.recommendedUnitPrice) || 0) },
  ]
  // Lo disponible de las categorías que se ven en pantalla (el inventario llega completo).
  const getReport = async () => {
    const visible = new Set(visibleCategories.map((category) => category.id))
    return {
      title: 'Inventario', fileBase: 'inventario',
      filterLabel: selectedId ? `Categoría ${categoryName.get(selectedId) ?? ''}` : normalizedQuery ? `Búsqueda “${query.trim()}”` : 'Todo lo disponible',
      columns: inventoryColumns,
      rows: activeInventory.filter((row) => visible.has(row.categoryId)).sort((a, b) => String(categoryName.get(a.categoryId)).localeCompare(String(categoryName.get(b.categoryId)), 'es')),
    }
  }

  if (!isReady) return <div className="min-h-full bg-cs-canvas text-cs-ink"><PageHeader title="Inventario" backTo="/mas" /><div className="page-content py-5"><LoadNotice error={error} onRetry={refetch} label="Cargando inventario…" /></div></div>

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Inventario" backTo="/mas" actions={<DownloadMenu getReport={getReport} />} />
      <div className="page-content space-y-4 pb-5 pt-3 md:pb-8">
        <section aria-label="Total para vender" className="grid gap-px overflow-hidden rounded-3xl bg-cs-panel text-white sm:grid-cols-2">
          <div className="p-5">
            <p className="text-xs font-bold uppercase tracking-[0.06em] text-cs-on-panel-muted">Para vender</p>
            <p className="mt-1 text-[2.25rem] font-extrabold leading-10 tabular-nums">{totalPieces}</p>
            <p className="mt-1 text-[13px] text-cs-on-panel-muted">{inventoryQuantityLabel(totalPieces, terms)} en {inStockCount} {inStockCount === 1 ? 'categoría' : 'categorías'}</p>
          </div>
          <div className="border-t border-white/10 p-5 sm:border-l sm:border-t-0">
            <p className="text-xs font-bold uppercase tracking-[0.06em] text-cs-on-panel-muted">A precio sugerido</p>
            <FitAmount as="p" minSize={18} className="mt-1 text-[2.25rem] font-extrabold leading-10 tabular-nums">{formatCurrency(suggestedValue)}</FitAmount>
            <p className="mt-1 text-[13px] text-cs-on-panel-muted">Si vendes todo lo disponible al precio sugerido</p>
          </div>
        </section>

        {selectedId ? (
          <p className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-cs-accent-soft px-4 py-3 text-sm text-cs-on-accent-soft">
            <span className="font-semibold">Mostrando la categoría de la alerta</span>
            <Link to="/inventario" className="summary-card inline-flex min-h-11 items-center rounded-xl px-2 font-bold underline">Ver todas</Link>
          </p>
        ) : categories.length > 5 && (
          <label className="flex min-h-12 items-center gap-2 rounded-2xl bg-cs-surface px-4 shadow-cs-card focus-within:ring-2 focus-within:ring-cs-focus">
            <Search aria-hidden="true" className="shrink-0 text-cs-muted" size={19} />
            <span className="sr-only">Buscar categoría</span>
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar categoría" className="min-w-0 flex-1 bg-transparent text-[15px] font-medium outline-none placeholder:text-cs-muted" />
          </label>
        )}

        <section aria-labelledby="categories-title">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 id="categories-title" className="text-[17px] font-bold">Por categoría</h2>
            <Link to="/productos-danados" className="summary-card inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-[13px] font-bold text-cs-accent"><TriangleAlert aria-hidden="true" size={15} />Registrar un daño</Link>
          </div>
          {visibleCategories.length === 0 ? (
            <p className="rounded-3xl bg-cs-surface p-5 text-[15px] text-cs-muted shadow-cs-card">{selectedId ? 'La categoría de la alerta ya no está disponible.' : normalizedQuery ? 'Ninguna categoría coincide con la búsqueda.' : `Todavía no hay categorías. Se crean al registrar una ${terms.purchaseSingularLower}.`}</p>
          ) : (
            <ul className="grid items-start gap-3 lg:grid-cols-2">
              {visibleCategories.map((category) => {
                const lots = activeInventory
                  .filter((inventory) => inventory.categoryId === category.id)
                  .sort((a, b) => String(purchaseDateOf.get(a.baleId) ?? '9999-12-31').localeCompare(String(purchaseDateOf.get(b.baleId) ?? '9999-12-31')) || String(a.baleCode).localeCompare(String(b.baleCode)))
                const pieces = available(category)
                const soldOut = pieces <= 0
                return (
                  <li key={category.id} className={`min-w-0 rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5 ${soldOut ? 'opacity-70' : ''}`}>
                    <div className="flex items-baseline justify-between gap-3">
                      <h3 className="min-w-0 truncate text-[15px] font-bold">{category.name}</h3>
                      {soldOut
                        ? <span className="shrink-0 rounded-full bg-cs-sunken px-2.5 py-0.5 text-xs font-bold text-cs-muted">Sin existencias</span>
                        : <p className="shrink-0 text-[15px]"><b className="tabular-nums">{pieces}</b> <span className="text-[13px] text-cs-muted">{inventoryQuantityLabel(pieces, terms)}</span></p>}
                    </div>
                    {lots.length > 0 && (
                      <ul className="mt-3 divide-y divide-cs-line rounded-2xl bg-cs-sunken px-3">
                        {lots.map((inventory, index) => (
                          <li key={inventory.id} className="flex items-center justify-between gap-3 py-2.5">
                            <span className="min-w-0">
                              <span className="flex flex-wrap items-center gap-x-2 text-[13px] font-bold">
                                {inventory.baleCode} · {inventory.availablePieces} disp.
                                {index === 0 && lots.length > 1 && <span className="rounded-full bg-cs-accent-soft px-2 py-px text-[11px] font-bold text-cs-on-accent-soft" title="La venta rápida elige primero la compra más antigua">Se elige primero</span>}
                              </span>
                              <span className="block text-xs text-cs-muted">Costo {formatCurrency(inventory.estimatedUnitCost)} · {getPricingLevel(inventory.priceLevel).label}</span>
                            </span>
                            <span className="shrink-0 text-right">
                              <span className="block text-[11px] text-cs-muted">Sugerido</span>
                              <b className="text-[15px] tabular-nums">{formatCurrency(inventory.recommendedUnitPrice)}</b>
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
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

export default InventoryPage
