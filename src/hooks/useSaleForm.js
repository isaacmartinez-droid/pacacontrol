import { usePacaData } from '../context/PacaDataContext'
import { getApi, isApiConfigured } from '../lib/api'
import { buildSaleRequest, fetchAllCustomers, fetchInventory, isRejectedWrite, mapApiSale, sendWrite } from '../lib/apiResources'
import { useApiQuery } from './useApiQuery'

const EMPTY = []

// Datos y envío de "Registrar venta". submitSale devuelve la venta guardada, o
// null si la pantalla debe mostrar lo que se escribió.
function useContextSaleForm() {
  const { data, registerSale, createCustomer, isLoading, error } = usePacaData()
  return {
    categories: data.categories,
    baleInventory: data.baleInventory,
    customers: data.customers,
    isReady: true,
    isLoading,
    error,
    canResend: false,
    createRequest: () => undefined,
    // Con código, la base rechazó los datos. Sin él (sin red) no se sabe.
    isRejected: (failure) => Boolean(failure?.code),
    async submitSale(order, request, onCustomerCreated) {
      let { customerId } = order
      if (customerId === 'new') {
        customerId = (await createCustomer({ ...order.newCustomer, isPriority: false })).id
        onCustomerCreated(customerId)
      }
      await registerSale({ ...order, customerId })
      return null
    },
  }
}

function useApiSaleForm() {
  const { refresh } = usePacaData()
  const inventory = useApiQuery('inventory', {}, fetchInventory)
  const customers = useApiQuery('customers', {}, fetchAllCustomers)
  return {
    categories: inventory.data?.categories ?? EMPTY,
    baleInventory: inventory.data?.baleInventory ?? EMPTY,
    customers: customers.data ?? EMPTY,
    isReady: Boolean(inventory.data && customers.data),
    isLoading: false,
    error: inventory.error ?? customers.error,
    refetch: () => Promise.all([inventory.refetch(), customers.refetch()]),
    // Un envío sin respuesta se repite con la misma clave: nunca se duplica.
    canResend: true,
    createRequest: buildSaleRequest,
    isRejected: isRejectedWrite,
    async submitSale(order, request) {
      try {
        return mapApiSale((await sendWrite(await getApi(), request)).sale)
      } finally {
        // Sin esperar: la venta ya se confirmó, o el inventario cambió.
        refresh({ silent: true })
      }
    },
  }
}

export const useSaleForm = isApiConfigured ? useApiSaleForm : useContextSaleForm
