import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { getApi } from '../lib/api'
import { usePacaData } from '../context/PacaDataContext'

// Lee un recurso de la API. `name` y `params` identifican la consulta y
// `fetcher(api, params, anterior)` la carga. Con `keepPrevious` sigue mostrando
// el resultado anterior mientras llega el de los nuevos parámetros.
export function useApiQuery(name, params, fetcher, { keepPrevious = false, enabled = true } = {}) {
  const { queryStore } = usePacaData()
  const key = JSON.stringify([name, params])
  const latest = useRef({ params, fetcher })
  latest.current = { params, fetcher }
  const previous = useRef(undefined)

  const subscribe = useCallback((listener) => queryStore.subscribe(key, listener), [queryStore, key])
  const snapshot = useSyncExternalStore(subscribe, () => queryStore.getSnapshot(key))

  useEffect(() => {
    if (!enabled) return
    const { params: currentParams, fetcher: currentFetcher } = latest.current
    queryStore.ensure(key, async (current) => currentFetcher(await getApi(), currentParams, current))
  }, [queryStore, key, enabled])

  useEffect(() => { if (snapshot.data !== undefined) previous.current = snapshot.data }, [snapshot.data])

  const loadWith = useCallback((loader) => queryStore.load(key, loader && (async (current) => loader(await getApi(), latest.current.params, current))), [queryStore, key])
  // null es una respuesta válida ("no existe"), distinta de "sin cargar".
  const data = snapshot.data === undefined && keepPrevious ? previous.current : snapshot.data
  return {
    data,
    error: snapshot.error,
    updatedAt: snapshot.updatedAt,
    isFetching: snapshot.isFetching,
    isLoading: enabled && data === undefined && !snapshot.error,
    refetch: () => loadWith(),
    loadWith,
  }
}
