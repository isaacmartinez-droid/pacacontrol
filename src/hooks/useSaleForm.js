import { usePacaData } from '../context/PacaDataContext'
import { getApi, isApiConfigured } from '../lib/api'
import { buildSaleRequest, isRejectedWrite, mapApiSale, sendWrite } from '../lib/apiResources'
import { useInventoryData } from './useInventoryData'

// Datos y envío de "Registrar venta". submitSale devuelve la venta guardada, o
// null si la pantalla debe mostrar lo que se escribió.
function useContextSaleForm() {
  const { data, registerSale, createCustomer } = usePacaData()
  return {
    ...useInventoryData(),
    customers: data.customers,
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
