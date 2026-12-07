// Caché mínima para las lecturas de la API en Go. Muestra lo último conocido
// mientras actualiza y evita peticiones simultáneas de la misma consulta.
// Cada cuenta crea su propio almacén, así nunca se mezclan datos de negocios.

const EMPTY = Object.freeze({ data: undefined, error: null, updatedAt: 0, isFetching: false })

export function createQueryStore({ now = Date.now } = {}) {
  const entries = new Map()

  function entryFor(key) {
    if (!entries.has(key)) entries.set(key, { snapshot: EMPTY, version: 0, loadedVersion: -1, promise: null, loader: null, listeners: new Set() })
    return entries.get(key)
  }

  function publish(entry, changes) {
    entry.snapshot = { ...entry.snapshot, ...changes }
    entry.listeners.forEach((listener) => listener())
  }

  async function run(entry, loader) {
    const version = entry.version
    let changes
    try {
      changes = { data: await loader(entry.snapshot.data), error: null, updatedAt: now() }
      entry.loadedVersion = version
    } catch (error) {
      changes = { error }
    }
    entry.promise = null
    publish(entry, { ...changes, isFetching: false })
    // Se invalidó durante la carga: el resultado ya podría ser viejo.
    if (entry.version !== version && entry.listeners.size) await start(entry, entry.loader)
  }

  function start(entry, loader) {
    if (entry.promise || !loader) return entry.promise ?? Promise.resolve()
    publish(entry, { isFetching: true })
    entry.promise = run(entry, loader)
    return entry.promise
  }

  return {
    getSnapshot: (key) => entries.get(key)?.snapshot ?? EMPTY,

    subscribe(key, listener) {
      const entry = entryFor(key)
      entry.listeners.add(listener)
      return () => entry.listeners.delete(listener)
    },

    // Registra cómo cargar la consulta y la carga si falta o está vencida.
    ensure(key, loader, maxAge = 15000) {
      const entry = entryFor(key)
      entry.loader = loader
      const isFresh = entry.loadedVersion === entry.version && now() - entry.snapshot.updatedAt < maxAge
      return isFresh ? Promise.resolve() : start(entry, loader)
    },

    // Carga ahora. Con otro loader permite, por ejemplo, añadir una página.
    load(key, loader) {
      const entry = entryFor(key)
      return start(entry, loader ?? entry.loader)
    },

    // Marca todo como vencido. Espera a que se actualice lo que está en pantalla.
    invalidate() {
      const active = []
      for (const [key, entry] of entries) {
        if (!entry.listeners.size) { entries.delete(key); continue }
        entry.version += 1
        active.push(start(entry, entry.loader))
      }
      return Promise.all(active).then(() => undefined)
    },
  }
}
