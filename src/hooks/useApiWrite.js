import { useCallback, useRef } from 'react'
import { usePacaData } from '../context/PacaDataContext'
import { ApiError, getApi } from '../lib/api'
import { isRejectedWrite, sendWrite } from '../lib/apiResources'

// Envía una escritura corta. Si no hubo respuesta y se repite lo mismo, usa la
// misma clave para no duplicar. Ventas y compras usan además un borrador.
export function useApiWrite() {
  const { refresh } = usePacaData()
  const unconfirmed = useRef({})
  return useCallback(async (method, path, body) => {
    const serialized = JSON.stringify(body)
    const previous = unconfirmed.current[method]
    const isRetry = previous?.path === path && previous.body === serialized
    if (previous && !isRetry && method === 'POST') {
      // Cambió los datos sin saber si lo anterior se guardó: se avisa una vez.
      unconfirmed.current[method] = null
      throw new ApiError(0, 'unconfirmed', 'No pudimos confirmar el envío anterior. Revisa si ya se guardó; si no, vuelve a intentarlo.')
    }
    const request = isRetry ? previous : { method, path, key: crypto.randomUUID(), body: serialized }
    unconfirmed.current[method] = request
    try {
      const result = await sendWrite(await getApi(), request)
      unconfirmed.current[method] = null
      await refresh({ silent: true })
      return result
    } catch (error) {
      if (isRejectedWrite(error)) unconfirmed.current[method] = null
      // 409: lo que se ve en pantalla ya no es lo que hay en el servidor.
      if (error.status === 409) refresh({ silent: true })
      throw error
    }
  }, [refresh])
}
