import { useCallback, useRef } from 'react'
import { usePacaData } from '../context/PacaDataContext'
import { getApi } from '../lib/api'
import { isRejectedWrite, sendWrite } from '../lib/apiResources'

// Envía una escritura corta. Si no hubo respuesta y se repite lo mismo, usa la
// misma clave para no duplicar. Las ventas usan además un borrador (useSaleForm).
export function useApiWrite() {
  const { refresh } = usePacaData()
  const pending = useRef(null)
  return useCallback(async (method, path, body) => {
    const serialized = JSON.stringify(body)
    const isRetry = pending.current?.method === method && pending.current.path === path && pending.current.body === serialized
    const request = isRetry ? pending.current : { method, path, key: crypto.randomUUID(), body: serialized }
    pending.current = request
    try {
      const result = await sendWrite(await getApi(), request)
      pending.current = null
      await refresh({ silent: true })
      return result
    } catch (error) {
      if (isRejectedWrite(error)) pending.current = null
      throw error
    }
  }, [refresh])
}
