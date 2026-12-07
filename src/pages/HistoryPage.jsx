import { useState } from 'react'
import { History } from 'lucide-react'
import { Link } from 'react-router-dom'
import LoadMore from '../components/common/LoadMore'
import PageHeader from '../components/common/PageHeader'
import { useHistory } from '../hooks/useRecords'
import { formatCurrency } from '../utils/currency'
import { formatBusinessDateTime } from '../utils/dates'
import { usePacaData } from '../context/PacaDataContext'
import { getBusinessTerms } from '../utils/businessProfile'

export default function HistoryPage() {
  const { data } = usePacaData()
  const terms = getBusinessTerms(data.businessProfile)
  const actionNames = { archived: `En archivo: ${terms.purchaseSingular}`, reactivated: `Reactivación: ${terms.purchaseSingular}`, purchase_corrected: `Corrección: ${terms.purchaseSingular}`, order_corrected: 'Pedido corregido', expense_corrected: 'Gasto corregido' }
  const [type, setType] = useState('all')
  const { rows, isLoading: loading, error, list, pages } = useHistory(type)

  const filters = [
    { id: 'all', label: 'Todo' },
    { id: 'bale', label: terms.purchasePlural },
    { id: 'sale', label: 'Pedidos' },
    { id: 'expense', label: 'Gastos' },
  ]

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Historial" backTo="/mas" />
      <div className="page-content space-y-4 pb-5 pt-3 md:pb-8">
        <p className="text-[13px] leading-5 text-cs-muted">Archivados, reactivaciones y correcciones de pedidos y gastos. Siempre se guarda cómo estaba antes.</p>
        <div role="group" aria-label="Mostrar" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
          {filters.map((filter) => {
            const isActive = filter.id === type
            return <button key={filter.id} type="button" aria-pressed={isActive} onClick={() => setType(filter.id)} className={`summary-card inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm font-bold transition ${isActive ? 'bg-cs-ink text-white' : 'bg-cs-surface text-cs-ink ring-1 ring-cs-line hover:ring-cs-line-strong'}`}>{filter.label}</button>
          })}
        </div>
        {error && <p role="alert" className="rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger">{error}</p>}
        {loading ? <p className="rounded-3xl bg-cs-surface p-5 text-[15px] text-cs-muted shadow-cs-card">Cargando historial…</p> : (
          <ul className="grid items-start gap-3 lg:grid-cols-2">
            {rows.map((row) => (
              <li key={row.id} className="min-w-0 rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
                <div className="flex items-start gap-3">
                  <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-cs-sunken text-cs-muted"><History size={18} /></span>
                  <div className="min-w-0 flex-1">
                    <h2 className="text-[15px] font-bold leading-6">{actionNames[row.action] ?? 'Cambio registrado'}{row.entity_type === 'bale' ? ' · ' + (row.after_state?.code ?? '') : ''}</h2>
                    <time className="block text-[13px] text-cs-muted">{formatBusinessDateTime(row.created_at)}</time>
                  </div>
                </div>
                {row.description && <p className="mt-2 text-[15px] leading-6 text-cs-muted">{row.description}</p>}
                {row.entity_type === 'sale' && <div className="mt-3 grid gap-2 sm:grid-cols-2"><Snapshot title="Antes" state={row.before_state} /><Snapshot title="Después" state={row.after_state} /></div>}
                {row.entity_type === 'expense' && (
                  <dl className="mt-3 grid gap-2 sm:grid-cols-2">
                    <ExpenseSnapshot title="Antes" state={row.before_state} />
                    <ExpenseSnapshot title="Después" state={row.after_state} />
                  </dl>
                )}
                <Link to={row.entity_type === 'expense' ? '/gastos' : row.entity_type === 'bale' ? '/pacas?paca=' + row.entity_id : '/ventas?venta=' + row.entity_id} className="summary-card mt-2 inline-flex min-h-11 items-center rounded-xl text-sm font-bold text-cs-accent">Ver {row.entity_type === 'expense' ? 'gastos' : row.entity_type === 'bale' ? terms.purchaseSingularLower : 'pedido'}</Link>
              </li>
            ))}
          </ul>
        )}
        {!loading && !rows.length && !error && <p className="rounded-3xl bg-cs-surface p-5 text-[15px] text-cs-muted shadow-cs-card">Todavía no hay cambios en esta sección.</p>}
        <LoadMore list={list} label="Cargar más cambios" />
        {pages && pages.count > pages.pageSize && (
          <div className="flex items-center justify-between gap-3">
            <button type="button" disabled={pages.page === 0 || loading} onClick={() => pages.setPage(pages.page - 1)} className="summary-card min-h-11 rounded-2xl bg-cs-surface px-4 text-sm font-bold text-cs-ink ring-1 ring-cs-line disabled:opacity-40">Anterior</button>
            <span className="text-[13px] text-cs-muted">Página {pages.page + 1} de {Math.max(1, Math.ceil(pages.count / pages.pageSize))}</span>
            <button type="button" disabled={!pages.hasNext || loading} onClick={() => pages.setPage(pages.page + 1)} className="summary-card min-h-11 rounded-2xl bg-cs-surface px-4 text-sm font-bold text-cs-ink ring-1 ring-cs-line disabled:opacity-40">Siguiente</button>
          </div>
        )}
        <p className="text-xs leading-5 text-cs-muted">El historial empezó con esta versión de la app. Las ventas y {terms.purchasePluralLower} anteriores siguen en sus pantallas.</p>
      </div>
    </div>
  )
}

function Snapshot({ title, state }) {
  const order = state?.order ?? state
  return (
    <section className="rounded-2xl bg-cs-sunken p-3">
      <h3 className="text-xs font-bold text-cs-muted">{title}</h3>
      <p className="mt-0.5 text-[15px] font-bold tabular-nums">Total: {formatCurrency(order?.total)}</p>
      <p className="text-[13px] text-cs-muted">{order?.fulfillment_method === 'delivery' ? 'Envío' : 'Retiro en tienda'} · pagado {formatCurrency(order?.paid_amount)}</p>
      {state?.items?.length > 0 && <ul className="mt-2 space-y-1 text-[13px] text-cs-muted">{state.items.map((item) => <li key={item.id}>{item.category_name ?? 'Artículo'} · {item.quantity} × {formatCurrency(item.unit_price)}{item.allocations?.length ? ' · ' + item.allocations.map((allocation) => allocation.bale_code).join(', ') : ''}</li>)}</ul>}
    </section>
  )
}

function ExpenseSnapshot({ title, state }) {
  return (
    <div className="rounded-2xl bg-cs-sunken p-3">
      <dt className="text-xs font-bold text-cs-muted">{title}</dt>
      <dd className="mt-0.5 text-[15px] font-bold tabular-nums">{formatCurrency(state?.amount)}</dd>
      <dd className="text-[13px] text-cs-muted">{state?.concept} · {state?.expense_date}</dd>
    </div>
  )
}
