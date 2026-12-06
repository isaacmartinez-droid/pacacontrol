import { useMemo } from 'react'
import { usePacaData } from '../context/PacaDataContext'
import { isApiConfigured } from '../lib/api'
import { fetchSale, saleOrderBody } from '../lib/apiResources'
import { useApiQuery } from './useApiQuery'
import { useApiWrite } from './useApiWrite'
import { useInventoryData } from './useInventoryData'

// ---- Cobrar el saldo y cambiar la entrega ----

function useContextSaleActions() {
  const { updateSaleDeliveryStatus, completeSalePayment } = usePacaData()
  return {
    setDeliveryStatus: (sale, deliveryStatus) => updateSaleDeliveryStatus(sale.id, deliveryStatus),
    payBalance: (sale, method) => completeSalePayment(sale.id, method),
  }
}

function useApiSaleActions() {
  const write = useApiWrite()
  const path = (sale) => `/v1/sales/${encodeURIComponent(sale.id)}`
  return {
    setDeliveryStatus: (sale, deliveryStatus) => write('PUT', `${path(sale)}/delivery-status`, { deliveryStatus }),
    // Se envía el saldo que se ve en pantalla: si cambió en otro dispositivo, el
    // servidor no cobra y la lista se actualiza.
    payBalance: (sale, method) => write('POST', `${path(sale)}/payments`, { amount: sale.balance.toFixed(2), method }),
  }
}

export const useSaleActions = isApiConfigured ? useApiSaleActions : useContextSaleActions

// ---- Editar un pedido ----

function useContextSaleEditor(saleId) {
  const { data, isLoading, updateSaleOrder } = usePacaData()
  return {
    sale: data.sales.find((item) => item.id === saleId),
    categories: data.categories,
    baleInventory: data.baleInventory,
    customers: data.customers,
    isLoading,
    updateSale: (order) => updateSaleOrder(saleId, order),
  }
}

// El inventario de la API no incluye lotes agotados. Si el pedido usa uno, se
// reconstruye con sus propios datos para poder conservarlo o reducirlo.
function withSaleLots(baleInventory, sale) {
  const known = new Set(baleInventory.map((item) => item.id))
  const missing = new Map((sale?.items ?? []).filter((item) => item.baleInventoryId && !known.has(item.baleInventoryId)).map((item) => [item.baleInventoryId, {
    id: item.baleInventoryId,
    baleId: item.baleId,
    baleCode: item.baleCode,
    categoryId: item.categoryId,
    categoryName: item.categoryName,
    isActive: !item.baleIsArchived,
    availablePieces: 0,
    estimatedUnitCost: item.referenceUnitCost,
    recommendedUnitPrice: item.recommendedUnitPrice,
  }]))
  return missing.size ? [...baleInventory, ...missing.values()] : baleInventory
}

function useApiSaleEditor(saleId) {
  const query = useApiQuery('sale', { id: saleId }, (api, { id }) => fetchSale(api, id), { fresh: true })
  const inventory = useInventoryData()
  const write = useApiWrite()
  const sale = inventory.isReady ? query.data ?? undefined : undefined
  return {
    sale,
    categories: inventory.categories,
    baleInventory: useMemo(() => withSaleLots(inventory.baleInventory, sale), [inventory.baleInventory, sale]),
    customers: null,
    isLoading: query.isLoading || !inventory.isReady,
    error: query.data === undefined ? query.error : inventory.isReady ? null : inventory.error,
    refetch: () => Promise.all([query.refetch(), inventory.refetch()]),
    updateSale: (order) => write('PUT', `/v1/sales/${encodeURIComponent(saleId)}`, { ...saleOrderBody(order), notes: order.notes ?? '' }),
  }
}

export const useSaleEditor = isApiConfigured ? useApiSaleEditor : useContextSaleEditor
