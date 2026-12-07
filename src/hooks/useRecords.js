import { useEffect, useState } from 'react'
import { usePacaData } from '../context/PacaDataContext'
import { isApiConfigured } from '../lib/api'
import {
  fetchCashPreview, fetchCashReconciliations, fetchCustomers, fetchDailySummaries, fetchDamagedProducts, fetchDashboard, fetchHistory,
  fetchLatestPurchase, fetchMore, fetchPurchaseOptions, fetchSales, PAGE_SIZE,
} from '../lib/apiResources'
import { getSupabaseClient } from '../lib/supabaseClient'
import { calculateCashReconciliation } from '../utils/cashReconciliation'
import { friendlyErrorMessage } from '../utils/errorMessages'
import { useApiQuery } from './useApiQuery'
import { useApiWrite } from './useApiWrite'

const loadList = (fetcher) => (api, filters, current) => fetcher(api, { ...filters, count: Math.max(PAGE_SIZE, current?.items.length ?? 0) })
const loadDamages = loadList(fetchDamagedProducts)
const loadHistory = loadList(fetchHistory)

const listState = (query, fetcher) => ({
  isLoading: query.isLoading,
  isFetching: query.isFetching,
  error: query.error,
  refetch: query.refetch,
  hasMore: Boolean(query.data?.nextCursor),
  loadMore: () => query.loadWith((api, filters, current) => fetchMore(fetcher, api, filters, current)),
})

// ---- Productos dañados ----

function useContextDamages(archived) {
  const { data, registerDamage } = usePacaData()
  const damagedProducts = data.damagedProducts.filter((item) => Boolean(item.isArchived) === archived)
  return { damagedProducts, total: damagedProducts.reduce((sum, item) => sum + item.quantity, 0), registerDamage, list: {} }
}

function useApiDamages(archived) {
  const query = useApiQuery('damages', { archived }, loadDamages, { keepPrevious: true })
  const write = useApiWrite()
  return {
    damagedProducts: query.data?.items ?? [],
    total: query.data?.totalQuantity ?? 0,
    registerDamage: ({ baleInventoryId, quantity, reason }) => write('POST', '/v1/damaged-products', { baleInventoryId, quantity, reason: reason.trim() }),
    list: listState(query, fetchDamagedProducts),
  }
}

export const useDamages = isApiConfigured ? useApiDamages : useContextDamages

// ---- Arqueo de caja ----

const mapCashRow = (row) => ({ id: row.id, startDate: row.start_date, endDate: row.end_date, expectedAmount: row.expected_amount, countedAmount: row.counted_amount, difference: row.difference, notes: row.notes, createdAt: row.created_at })

function useContextCash(form) {
  const { data, isLoading, error } = usePacaData()
  const [rows, setRows] = useState([])
  const [historyError, setHistoryError] = useState('')
  const { unknownExpenses, ...summary } = calculateCashReconciliation(data, form)

  useEffect(() => {
    let cancelled = false
    getSupabaseClient().from('cash_reconciliations').select('*').order('created_at', { ascending: false }).limit(20)
      .then(({ data: result, error: loadError }) => {
        if (cancelled) return
        if (loadError) setHistoryError('No se pudo cargar el historial. Comprueba que la actualización SQL de arqueos esté instalada.')
        else setRows((result ?? []).map(mapCashRow))
      }).catch(() => { if (!cancelled) setHistoryError('No se pudo cargar el historial de arqueos.') })
    return () => { cancelled = true }
  }, [])

  return {
    summary: { ...summary, unknownExpenseCount: unknownExpenses.length },
    isLoading,
    error,
    rows,
    historyError,
    async save() {
      const { data: result, error: saveError } = await getSupabaseClient().rpc('save_cash_reconciliation', {
        p_start_date: form.startDate, p_end_date: form.endDate, p_opening: Number(form.opening),
        p_other_income: Number(form.otherIncome), p_other_outflows: Number(form.otherOutflows),
        p_counted: Number(form.counted), p_notes: form.notes.trim() || null,
      })
      if (saveError) throw saveError
      const row = mapCashRow(Array.isArray(result) ? result[0] : result)
      setRows((previous) => [row, ...previous].slice(0, 20))
      setHistoryError('')
      return row
    },
  }
}

function useApiCash(form) {
  const { startDate, endDate } = form
  const preview = useApiQuery('cashPreview', { startDate, endDate }, fetchCashPreview, { enabled: Boolean(startDate && endDate && startDate <= endDate) })
  const history = useApiQuery('cashHistory', {}, (api) => fetchCashReconciliations(api, { count: 20 }))
  const write = useApiWrite()
  const cents = (value) => Math.round((Number(value) || 0) * 100)
  const { data } = preview
  const expected = data && cents(form.opening) + cents(data.collected) + cents(form.otherIncome) - cents(data.cashExpenses) - cents(form.otherOutflows)
  return {
    summary: data ? { ...data, expected: expected / 100, difference: (cents(form.counted) - expected) / 100 } : null,
    isLoading: preview.isFetching,
    error: preview.error?.message ?? '',
    rows: history.data?.items ?? [],
    historyError: history.error?.message ?? '',
    save: () => write('POST', '/v1/cash-reconciliations', {
      startDate, endDate, opening: String(form.opening), otherIncome: String(form.otherIncome),
      otherOutflows: String(form.otherOutflows), counted: String(form.counted), notes: form.notes.trim(),
    }),
  }
}

export const useCash = isApiConfigured ? useApiCash : useContextCash

// ---- Historial de cambios ----

const HISTORY_PAGE_SIZE = 20

function useContextHistory(type) {
  const [page, setPage] = useState(0)
  const [state, setState] = useState({ rows: [], count: 0, isLoading: true, error: '' })
  useEffect(() => setPage(0), [type])
  useEffect(() => {
    let cancelled = false
    setState((current) => ({ ...current, rows: [], isLoading: true, error: '' }))
    async function fetchRows() {
      try {
        let query = getSupabaseClient().from('business_history').select('*', { count: 'exact' })
        if (type !== 'all') query = query.eq('entity_type', type)
        const result = await query.order('created_at', { ascending: false }).order('id').range(page * HISTORY_PAGE_SIZE, (page + 1) * HISTORY_PAGE_SIZE - 1)
        if (result.error) throw result.error
        if (!cancelled) setState({ rows: result.data, count: result.count ?? 0, isLoading: false, error: '' })
      } catch (failure) {
        if (!cancelled) setState((current) => ({ ...current, isLoading: false, error: friendlyErrorMessage(failure, 'No fue posible cargar el historial.') }))
      }
    }
    fetchRows()
    return () => { cancelled = true }
  }, [page, type])
  return { ...state, list: {}, pages: { page, count: state.count, setPage, hasNext: (page + 1) * HISTORY_PAGE_SIZE < state.count, pageSize: HISTORY_PAGE_SIZE } }
}

function useApiHistory(type) {
  const query = useApiQuery('history', { entityType: type === 'all' ? '' : type }, loadHistory)
  return { rows: query.data?.items ?? [], isLoading: query.isLoading, error: query.error?.message ?? '', list: listState(query, fetchHistory), pages: null }
}

export const useHistory = isApiConfigured ? useApiHistory : useContextHistory

// ---- Reportes ----

function useContextReports() {
  const { data } = usePacaData()
  return { isReady: true, summary: data.dailySummaries[0], bale: data.bales[0] }
}

function useApiReports() {
  const summaries = useApiQuery('dailySummaries', {}, fetchDailySummaries)
  const purchase = useApiQuery('latestPurchase', {}, fetchLatestPurchase)
  return {
    isReady: summaries.data !== undefined && purchase.data !== undefined,
    error: summaries.error ?? purchase.error,
    refetch: () => Promise.all([summaries.refetch(), purchase.refetch()]),
    summary: summaries.data?.[0],
    bale: purchase.data,
  }
}

export const useReports = isApiConfigured ? useApiReports : useContextReports

// ---- Primeros pasos ----

function useContextProgress() {
  const { data } = usePacaData()
  return {
    hasPurchase: data.bales.length > 0,
    hasInventory: data.baleInventory.length > 0,
    hasCustomer: data.customers.length > 0,
    hasSale: data.sales.length > 0,
    hasFollowUp: data.sales.some((sale) => sale.balance > 0 || (sale.fulfillmentMethod === 'delivery' && sale.deliveryStatus !== 'delivered')),
  }
}

function useApiProgress() {
  const purchases = useApiQuery('purchaseOptions', {}, fetchPurchaseOptions)
  const customers = useApiQuery('firstCustomer', {}, (api) => fetchCustomers(api, { count: 1 }))
  const sales = useApiQuery('firstSale', {}, (api) => fetchSales(api, { count: 1 }))
  const dashboard = useApiQuery('dashboard', { period: 'month', baleId: '' }, fetchDashboard)
  const financials = dashboard.data?.financials
  const hasPurchase = Boolean(purchases.data?.length)
  return {
    hasPurchase,
    hasInventory: hasPurchase,
    hasCustomer: Boolean(customers.data?.items.length),
    hasSale: Boolean(sales.data?.items.length),
    hasFollowUp: Boolean(financials && (financials.receivables > 0 || financials.pendingDeliveries > 0)),
  }
}

export const useBusinessProgress = isApiConfigured ? useApiProgress : useContextProgress
