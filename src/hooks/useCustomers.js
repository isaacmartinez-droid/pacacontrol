import { useEffect, useMemo, useState } from 'react'
import { usePacaData } from '../context/PacaDataContext'
import { isApiConfigured } from '../lib/api'
import { customerBody, fetchCustomer, fetchCustomers, fetchMore, fetchSales, PAGE_SIZE } from '../lib/apiResources'
import { useApiQuery } from './useApiQuery'
import { useApiWrite } from './useApiWrite'
import { findCustomerMatches, phoneKey } from '../utils/customerMatches'

const loadPage = (fetcher) => (api, filters, current) => fetcher(api, { ...filters, count: Math.max(PAGE_SIZE, current?.items.length ?? 0) })
const loadCustomers = loadPage(fetchCustomers)
const loadSales = loadPage(fetchSales)

function useDebounced(value, delay = 300) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay])
  return settled
}

const listState = (query, fetcher) => ({
  isLoading: query.isLoading,
  isFetching: query.isFetching,
  error: query.error,
  refetch: query.refetch,
  hasMore: Boolean(query.data?.nextCursor),
  loadMore: () => query.loadWith((api, filters, current) => fetchMore(fetcher, api, filters, current)),
})

// ---- Lista ----

function useContextCustomers({ search, filter }) {
  const { data } = usePacaData()
  const customers = useMemo(() => {
    const balances = new Map()
    for (const sale of data.sales) if (sale.customerId && sale.balance > 0) balances.set(sale.customerId, (balances.get(sale.customerId) ?? 0) + sale.balance)
    return data.customers.map((customer) => ({ ...customer, balance: balances.get(customer.id) ?? 0 }))
  }, [data.customers, data.sales])
  const text = search.trim().toLocaleLowerCase('es')
  const digits = text.replace(/\s/g, '')
  const filtered = customers.filter((customer) => (!text || customer.name.toLocaleLowerCase('es').includes(text) || (customer.phone ?? '').replace(/\s/g, '').includes(digits))
    && (filter === 'all' || (filter === 'pending' && customer.balance > 0) || (filter === 'priority' && customer.priority)))
  // Con "Te deben" primero quien más debe.
  if (filter === 'pending') filtered.sort((a, b) => b.balance - a.balance)
  return {
    customers: filtered,
    counts: { all: customers.length, pending: customers.filter((customer) => customer.balance > 0).length, priority: customers.filter((customer) => customer.priority).length },
    totalOwed: customers.reduce((sum, customer) => sum + customer.balance, 0),
  }
}

function useApiCustomers({ search, filter }) {
  const query = useApiQuery('customers', { q: useDebounced(search.trim()), filter }, loadCustomers, { keepPrevious: true })
  return { customers: query.data?.items ?? [], counts: query.data?.counts ?? { all: 0, pending: 0, priority: 0 }, totalOwed: query.data?.totalOwed ?? null, ...listState(query, fetchCustomers) }
}

export const useCustomers = isApiConfigured ? useApiCustomers : useContextCustomers

// Resultados del buscador de la venta. Solo existe con la API.
export function useCustomerSearch(text) {
  const q = useDebounced(text.trim())
  const query = useApiQuery('customerSearch', { q }, (api, params) => fetchCustomers(api, { ...params, count: 8 }), { enabled: Boolean(q), keepPrevious: true })
  return { customers: q && text.trim() ? query.data?.items ?? [] : [], isSearching: Boolean(text.trim()) && (q !== text.trim() || query.isFetching), error: query.error }
}

// ---- Posibles repetidos al crear un cliente ----

// Devuelve { matches, isChecking }. isChecking: la búsqueda aún no respondió.
function useContextCustomerMatches({ name, phone }) {
  const { data } = usePacaData()
  const matches = useMemo(() => findCustomerMatches(data.customers, { name, phone }), [data.customers, name, phone])
  return { matches, isChecking: false }
}

function useApiCustomerMatches({ name, phone }) {
  const byName = useCustomerSearch(String(name ?? '').replace(/\s+/g, ' ').trim())
  // Solo con un número completo; el servidor busca por subcadena del teléfono guardado.
  const byPhone = useCustomerSearch(phoneKey(phone))
  const matches = useMemo(() => findCustomerMatches([...byPhone.customers, ...byName.customers], { name, phone }), [byName.customers, byPhone.customers, name, phone])
  return { matches, isChecking: byName.isSearching || byPhone.isSearching }
}

export const useCustomerMatches = isApiConfigured ? useApiCustomerMatches : useContextCustomerMatches

// ---- Un cliente ----

function useContextCustomer(customerId) {
  const { data, isLoading } = usePacaData()
  return { customer: data.customers.find((item) => item.id === customerId), isLoading }
}

function useApiCustomer(customerId) {
  const query = useApiQuery('customer', { id: customerId }, (api, { id }) => fetchCustomer(api, id))
  return { customer: query.data ?? undefined, isLoading: query.isLoading, error: query.data === undefined ? query.error : null, refetch: query.refetch }
}

export const useCustomer = isApiConfigured ? useApiCustomer : useContextCustomer

function useContextCustomerSales(customerId) {
  const { data } = usePacaData()
  const sales = useMemo(() => data.sales.filter((sale) => sale.customerId === customerId), [data.sales, customerId])
  return {
    sales,
    totals: sales.reduce((sum, sale) => ({
      purchased: sum.purchased + sale.total,
      paid: sum.paid + sale.paidAmount,
      balance: sum.balance + sale.balance,
      profit: sum.profit + sale.estimatedProfit,
      pendingOrders: sum.pendingOrders + (sale.balance > 0 ? 1 : 0),
    }), { purchased: 0, paid: 0, balance: 0, profit: 0, pendingOrders: 0 }),
  }
}

function useApiCustomerSales(customerId) {
  const { customer } = useApiCustomer(customerId)
  const query = useApiQuery('sales', { customerId }, loadSales)
  const sales = query.data?.items ?? []
  const totals = customer?.totals ?? { purchased: 0, paid: 0, balance: 0, profit: 0 }
  return { sales, totals: { pendingOrders: sales.filter((sale) => sale.balance > 0).length, ...totals }, ...listState(query, fetchSales) }
}

export const useCustomerSales = isApiConfigured ? useApiCustomerSales : useContextCustomerSales

// ---- Guardar ----

function useContextSaveCustomer() {
  const { createCustomer, updateCustomer } = usePacaData()
  return { createCustomer, updateCustomer }
}

function useApiSaveCustomer() {
  const write = useApiWrite()
  return {
    createCustomer: (form) => write('POST', '/v1/customers', customerBody(form)),
    updateCustomer: (id, form) => write('PUT', `/v1/customers/${encodeURIComponent(id)}`, customerBody(form)),
  }
}

export const useSaveCustomer = isApiConfigured ? useApiSaveCustomer : useContextSaveCustomer
