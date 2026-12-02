import { ChevronRight, Crown, Search, UserPlus, Users } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useMemo, useState } from 'react'
import EmptyState from '../components/common/EmptyState'
import PageHeader from '../components/common/PageHeader'
import { usePacaData } from '../context/PacaDataContext'
import { formatCurrency } from '../utils/currency'

export function customerInitials(name = '') {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '·'
}

function CustomersPage() {
  const { data } = usePacaData()
  const customers = data.customers
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')
  const balanceByCustomer = useMemo(() => data.sales.reduce((balances, sale) => {
    if (!sale.customerId || sale.balance <= 0) return balances
    balances.set(sale.customerId, (balances.get(sale.customerId) ?? 0) + sale.balance)
    return balances
  }, new Map()), [data.sales])
  const balanceOf = (customer) => balanceByCustomer.get(customer.id) ?? 0
  const normalizedSearch = search.trim().toLocaleLowerCase('es')
  const filters = [
    { id: 'all', label: 'Todos', match: () => true },
    { id: 'pending', label: 'Te deben', match: (customer) => balanceOf(customer) > 0 },
    { id: 'priority', label: 'Prioritarios', match: (customer) => customer.priority },
  ]
  const activeFilter = filters.find((item) => item.id === filter) ?? filters[0]
  const filteredCustomers = customers
    .filter((customer) => !normalizedSearch || customer.name.toLocaleLowerCase('es').includes(normalizedSearch) || (customer.phone ?? '').replace(/\s/g, '').includes(normalizedSearch.replace(/\s/g, '')))
    .filter(activeFilter.match)
  // Con "Te deben" primero quien más debe.
  if (filter === 'pending') filteredCustomers.sort((a, b) => balanceOf(b) - balanceOf(a))
  const totalOwed = customers.reduce((sum, customer) => sum + balanceOf(customer), 0)

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Clientes" eyebrow={`${customers.length} ${customers.length === 1 ? 'cliente' : 'clientes'}`} />
      <div className="page-content space-y-4 pb-5 pt-3 md:pb-8">
        {customers.length === 0 ? (
          <div className="max-w-3xl">
            <EmptyState
              icon={Users}
              title="Aún no tienes clientes registrados"
              description="Agrega tu primer cliente para asociarlo a una venta y ver su historial de compras."
              action={{ to: '/clientes/nuevo', label: 'Registrar cliente' }}
            />
          </div>
        ) : (
          <>
            <div className="flex gap-3">
              <label className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-2xl bg-cs-surface px-4 shadow-cs-card focus-within:ring-2 focus-within:ring-cs-focus">
                <Search aria-hidden="true" className="shrink-0 text-cs-muted" size={19} />
                <span className="sr-only">Buscar cliente por nombre o teléfono</span>
                <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar por nombre o teléfono" className="min-h-11 min-w-0 flex-1 self-stretch bg-transparent text-[15px] font-medium outline-none placeholder:text-cs-muted" />
              </label>
              <Link to="/clientes/nuevo" aria-label="Nuevo cliente" className="auth-primary inline-flex min-h-12 shrink-0 items-center gap-2 rounded-2xl bg-cs-accent px-4 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover sm:px-5">
                <UserPlus aria-hidden="true" size={19} /><span className="hidden sm:inline">Nuevo cliente</span>
              </Link>
            </div>

            <div role="group" aria-label="Filtrar clientes" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
              {filters.map((item) => {
                const isActive = item.id === filter
                return (
                  <button key={item.id} type="button" aria-pressed={isActive} onClick={() => setFilter(item.id)} className={`summary-card inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-bold transition ${isActive ? 'bg-cs-ink text-white' : 'bg-cs-surface text-cs-ink ring-1 ring-cs-line hover:ring-cs-line-strong'}`}>
                    {item.label}<span className={`rounded-full px-1.5 text-xs tabular-nums ${isActive ? 'bg-white/20' : 'bg-cs-sunken text-cs-muted'}`}>{customers.filter(item.match).length}</span>
                  </button>
                )
              })}
            </div>

            {filter === 'pending' && totalOwed > 0 && (
              <p className="flex items-baseline justify-between gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-amber-900">
                <span className="text-[13px] font-semibold">Total que te deben</span>
                <b className="text-lg tabular-nums">{formatCurrency(totalOwed)}</b>
              </p>
            )}

            {filteredCustomers.length === 0 ? (
              <div className="rounded-3xl bg-cs-surface p-6 text-center shadow-cs-card">
                <p className="text-[15px] font-bold">{normalizedSearch ? 'Ningún cliente coincide con la búsqueda.' : filter === 'pending' ? 'Nadie te debe. Todos están al día.' : 'No tienes clientes marcados como prioritarios.'}</p>
                <button type="button" onClick={() => { setSearch(''); setFilter('all') }} className="summary-card mt-2 inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-bold text-cs-accent">Ver todos los clientes</button>
              </div>
            ) : (
              <ul className="grid gap-3 lg:grid-cols-2">
                {filteredCustomers.map((customer) => {
                  const balance = balanceOf(customer)
                  return (
                    <li key={customer.id} className="min-w-0">
                      <Link to={`/clientes/${customer.id}`} className="summary-card grid min-h-[4.5rem] grid-cols-[2.75rem_minmax(0,1fr)_auto_1rem] items-center gap-3 rounded-3xl bg-cs-surface p-4 shadow-cs-card hover:bg-[#fbfcfd]">
                        <span aria-hidden="true" className="grid size-11 place-items-center rounded-full bg-cs-accent-soft text-[15px] font-extrabold text-cs-on-accent-soft">{customerInitials(customer.name)}</span>
                        <span className="min-w-0">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-[15px] font-bold leading-6">{customer.name}</span>
                            {customer.priority && <Crown aria-label="Prioritario" className="shrink-0 text-amber-600" size={15} />}
                          </span>
                          <span className="block truncate text-[13px] text-cs-muted">{customer.purchases} {customer.purchases === 1 ? 'compra' : 'compras'}{customer.phone ? ` · ${customer.phone}` : ''}</span>
                        </span>
                        <span className="text-right">
                          {balance > 0
                            ? <><span className="block text-xs font-semibold text-amber-800">Debe</span><b className="block text-[15px] tabular-nums text-amber-800">{formatCurrency(balance)}</b></>
                            : <><span className="block text-xs text-cs-muted">Compró</span><b className="block text-[15px] tabular-nums">{formatCurrency(customer.totalSpent)}</b></>}
                        </span>
                        <ChevronRight aria-hidden="true" className="text-cs-line-strong" size={16} />
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  )
}

export default CustomersPage
