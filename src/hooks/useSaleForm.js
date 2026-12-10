import { usePacaData } from '../context/PacaDataContext'
import { getApi, isApiConfigured } from '../lib/api'
import { buildSaleRequest, isRejectedWrite, mapApiSale, sendWrite } from '../lib/apiResources'
import { useInventoryData } from './useInventoryData'

// Datos y envío de "Registrar venta". submitSale devuelve la venta guardada (al
// menos su id) para poder marcarla como entregada.
function useContextSaleForm() {
  const { data, registerSale, createCustomer } = usePacaData()
  return {
    ...useInventoryData(),
    customers: data.customers,
    // Cada envío lleva una clave. Si no llegó la respuesta, se repite igual y la
    // base devuelve la venta ya guardada en vez de registrarla dos veces.
    canResend: true,
    createRequest: (order) => ({ order, requestId: crypto.randomUUID() }),
    // Con código, la base rechazó los datos. Sin él (sin red) no se sabe.
    isRejected: (failure) => Boolean(failure?.code),
    async submitSale(order, request, onCustomerCreated) {
      const base = order ?? request?.order
      let { customerId } = base
      if (customerId === 'new') {
        customerId = (await createCustomer({ ...base.newCustomer, isPriority: false })).id
        onCustomerCreated(customerId)
        // Si se reintenta, no se vuelve a crear el cliente.
        if (request?.order) request.order = { ...request.order, customerId }
      }
      return registerSale({ ...base, customerId, requestId: request?.requestId })
    },
  }
}

function useApiSaleForm() {
  const { refresh } = usePacaData()
  return {
    ...useInventoryData(),
    // Sin lista: los clientes se buscan en el servidor.
    customers: null,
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
