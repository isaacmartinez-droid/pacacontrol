import { usePacaData } from '../context/PacaDataContext'
import { isApiConfigured } from '../lib/api'
import { fetchDashboard, fetchPurchaseOptions } from '../lib/apiResources'
import { getActiveBale, getBaleSales } from '../utils/baleFinancials'
import { calculateDashboardFinancials } from '../utils/dashboardFinancials'
import { useApiQuery } from './useApiQuery'

function useContextDashboard(period, baleId) {
  const { data, isLoading } = usePacaData()
  const activeBale = getActiveBale(data.bales, baleId)
  return {
    isReady: true,
    isLoading,
    error: null,
    period,
    financials: calculateDashboardFinancials(data, period, new Date(), baleId),
    availablePieces: data.categories.reduce((total, category) => total + category.availablePieces, 0),
    damagedPieces: data.bales.filter((bale) => !bale.isArchived).reduce((total, bale) => total + bale.damagedPieces, 0),
    activeBale,
    automaticBale: getActiveBale(data.bales),
    activeBales: data.bales.filter((bale) => !bale.isArchived),
    baleSales: getBaleSales(data.sales, activeBale?.id),
  }
}

function useApiDashboard(selectedPeriod, baleId) {
  const dashboard = useApiQuery('dashboard', { period: selectedPeriod, baleId }, fetchDashboard, { keepPrevious: true })
  const purchases = useApiQuery('purchaseOptions', {}, fetchPurchaseOptions)
  const activeBales = (purchases.data ?? []).filter((bale) => !bale.isArchived)
  const { data } = dashboard
  return {
    isReady: Boolean(data),
    isLoading: dashboard.isFetching,
    error: dashboard.error,
    refetch: dashboard.refetch,
    // El período de los datos visibles: al cambiar de pestaña, los títulos no
    // se adelantan a las cifras.
    period: data?.period ?? selectedPeriod,
    financials: data?.financials,
    availablePieces: data?.availablePieces,
    damagedPieces: data?.damagedPieces,
    activeBale: data?.activeBale ?? undefined,
    automaticBale: activeBales.find((bale) => bale.id === data?.automaticBaleId),
    activeBales,
    baleSales: data?.recentSales ?? [],
  }
}

// VITE_API_URL se fija al compilar, así que el orden de los hooks no cambia.
export const useDashboardData = isApiConfigured ? useApiDashboard : useContextDashboard
