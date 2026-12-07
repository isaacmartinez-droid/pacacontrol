import { usePacaData } from '../context/PacaDataContext'
import { getApi, isApiConfigured } from '../lib/api'
import { buildPurchaseRequest, fetchPurchase, fetchPurchaseOptions, isRejectedWrite, purchaseUpdateBody, sendWrite } from '../lib/apiResources'
import { calculateBaleFinancials, getActiveBale } from '../utils/baleFinancials'
import { recordedCategories } from '../utils/recordedPreferences'
import { useApiQuery } from './useApiQuery'
import { useApiWrite } from './useApiWrite'
import { useInventoryData } from './useInventoryData'

// ---- Una compra con su inventario y otros gastos ----

function useContextPurchase(baleId) {
  const { data, isLoading } = usePacaData()
  const bale = data.bales.find((item) => item.id === baleId)
  const inventory = data.baleInventory.filter((item) => item.baleId === baleId)
  return {
    bale,
    inventory,
    otherExpenseItems: data.baleOtherExpenses.filter((item) => item.baleId === baleId),
    finances: bale ? calculateBaleFinancials(bale, inventory, data.expenses) : null,
    isLoading,
  }
}

// `fresh` espera datos recientes: se usa al editar, para no guardar encima de
// un cambio hecho en otro dispositivo.
function useApiPurchase(baleId, { fresh = false } = {}) {
  const query = useApiQuery('purchase', { id: baleId ?? '' }, (api, { id }) => fetchPurchase(api, id), { enabled: Boolean(baleId), fresh })
  return {
    bale: query.data ?? undefined,
    inventory: query.data?.inventory ?? [],
    otherExpenseItems: query.data?.otherExpenseItems ?? [],
    finances: query.data?.financials ?? null,
    isLoading: query.isLoading,
    error: query.data === undefined ? query.error : null,
    refetch: query.refetch,
  }
}

export const usePurchase = isApiConfigured ? useApiPurchase : useContextPurchase

// ---- Lista para el selector ----

const optionStatus = (option) => option.isArchived ? 'En archivo' : option.availablePieces > 0 ? 'En venta' : 'Sin existencias'

function useContextPurchaseOptions() {
  const { data, isLoading } = usePacaData()
  return { options: data.bales, isLoading }
}

function useApiPurchaseOptions() {
  const query = useApiQuery('purchaseOptions', {}, fetchPurchaseOptions)
  return {
    options: (query.data ?? []).map((option) => ({ ...option, status: optionStatus(option) })),
    isLoading: query.isLoading,
    error: query.data ? null : query.error,
    refetch: query.refetch,
  }
}

export const usePurchaseOptions = isApiConfigured ? useApiPurchaseOptions : useContextPurchaseOptions

// La compra que muestra la pantalla de compras según la URL.
export function usePurchaseScreen({ selectedId, showArchived }) {
  const list = usePurchaseOptions()
  const selected = list.options.find((item) => item.id === selectedId)
  const archived = showArchived || Boolean(selected?.isArchived)
  const bales = list.options.filter((item) => item.isArchived === archived)
  const current = selected ?? (archived ? bales[0] : getActiveBale(list.options))
  const detail = usePurchase(current?.id)
  return {
    ...detail,
    archived,
    bales,
    counts: { active: list.options.filter((item) => !item.isArchived).length, archived: list.options.filter((item) => item.isArchived).length },
    isLoading: list.isLoading || detail.isLoading,
    error: list.error ?? detail.error,
    refetch: list.error ? list.refetch : detail.refetch,
  }
}

// ---- Corregir y archivar ----

function useContextSavePurchase() {
  const { updateBale, archiveBale } = usePacaData()
  return { updateBale, archiveBale }
}

function useApiSavePurchase() {
  const write = useApiWrite()
  const path = (id) => `/v1/purchases/${encodeURIComponent(id)}`
  return {
    updateBale: (id, values) => write('PUT', path(id), purchaseUpdateBody(values)),
    archiveBale: (id, archived) => write('PUT', `${path(id)}/archive`, { archived }),
  }
}

export const useSavePurchase = isApiConfigured ? useApiSavePurchase : useContextSavePurchase

// ---- Compra nueva. Mismo esquema que useSaleForm ----

function useContextPurchaseForm() {
  const { data, createBale, isLoading } = usePacaData()
  return {
    categories: data.categories,
    suggestedCategories: recordedCategories(data),
    isLoading,
    canResend: false,
    createRequest: () => undefined,
    isRejected: (failure) => Boolean(failure?.code),
    submitPurchase: (values) => createBale(values),
  }
}

function useApiPurchaseForm() {
  const { refresh } = usePacaData()
  const { categories, baleInventory } = useInventoryData()
  return {
    categories,
    suggestedCategories: recordedCategories({ categories, baleInventory, bales: [] }),
    isLoading: false,
    canResend: true,
    createRequest: buildPurchaseRequest,
    isRejected: isRejectedWrite,
    async submitPurchase(values, request) {
      const { purchase } = await sendWrite(await getApi(), request)
      refresh({ silent: true })
      return { ...purchase, categoryNames: purchase.inventory.map((item) => item.categoryName) }
    },
  }
}

export const usePurchaseForm = isApiConfigured ? useApiPurchaseForm : useContextPurchaseForm
