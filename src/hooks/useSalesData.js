import { usePacaData } from '../context/PacaDataContext'
import { isApiConfigured } from '../lib/api'
import { fetchMoreSales, fetchPurchaseOptions, fetchSale, fetchSales, SALES_PAGE_SIZE } from '../lib/apiResources'
import { getBaleSales } from '../utils/baleFinancials'
import { useApiQuery } from './useApiQuery'

function useContextSales({ baleId, archived, selectedId }) {
  const { data } = usePacaData()
  const scopedSales = baleId ? getBaleSales(data.sales, baleId) : data.sales
  return {
    bales: data.bales,
    sales: scopedSales.filter((sale) => Boolean(sale.isArchived) === archived),
    selectedSale: selectedId ? scopedSales.find((sale) => sale.id === selectedId) : null,
    isLoading: false,
    isSelectedLoading: false,
    error: null,
    hasMore: false,
  }
}

function loadSales(api, filters, current) {
  return fetchSales(api, { ...filters, count: Math.max(SALES_PAGE_SIZE, current?.items.length ?? 0) })
}

function useApiSales({ baleId, archived, selectedId }) {
  const list = useApiQuery('sales', { baleId: baleId ?? '', archived }, loadSales)
  const purchases = useApiQuery('purchaseOptions', {}, fetchPurchaseOptions)
  const selected = useApiQuery('sale', { id: selectedId ?? '' }, (api, { id }) => fetchSale(api, id), { enabled: Boolean(selectedId) })
  const belongsToBale = !baleId || selected.data?.items.some((item) => item.baleId === baleId)
  return {
    bales: purchases.data ?? [],
    sales: list.data?.items ?? [],
    selectedSale: selectedId && selected.data && belongsToBale ? selected.data : null,
    isLoading: list.isLoading,
    isSelectedLoading: selected.isLoading,
    error: list.error ?? selected.error,
    refetch: () => Promise.all([list.refetch(), selectedId ? selected.refetch() : null]),
    hasMore: Boolean(list.data?.nextCursor),
    isFetching: list.isFetching,
    loadMore: () => list.loadWith(fetchMoreSales),
  }
}

export const useSalesData = isApiConfigured ? useApiSales : useContextSales
