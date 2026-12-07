import { usePacaData } from '../context/PacaDataContext'
import { isApiConfigured } from '../lib/api'
import { fetchInventory } from '../lib/apiResources'
import { useApiQuery } from './useApiQuery'

const EMPTY = []

function useContextInventory() {
  const { data, isLoading, error } = usePacaData()
  return { categories: data.categories, baleInventory: data.baleInventory, isReady: true, isLoading, error }
}

function useApiInventory() {
  const query = useApiQuery('inventory', {}, fetchInventory)
  return {
    categories: query.data?.categories ?? EMPTY,
    baleInventory: query.data?.baleInventory ?? EMPTY,
    isReady: Boolean(query.data),
    isLoading: false,
    error: query.error,
    refetch: query.refetch,
  }
}

export const useInventoryData = isApiConfigured ? useApiInventory : useContextInventory
