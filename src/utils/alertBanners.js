// Qué alertas aparecen como aviso emergente. La campana sigue mostrando todas;
// aquí solo se decide qué interrumpe, y a lo sumo una vez al día por alerta.
//
// - Solo alertas sin leer.
// - Solo lo urgente (alert.urgent) o lo nuevo: una alerta que este dispositivo
//   nunca había visto.
// - En Inicio no se repite lo que ya muestra "Requiere tu atención".
// - Una alerta que ya apareció (o se cerró) hoy no vuelve hasta mañana.
export const HOME_ATTENTION_TYPES = new Set(['debt', 'delivery', 'stock', 'bale', 'damage'])

export function planAlertBanners(notifications, memory = {}, { today, onHome = false } = {}) {
  const seen = memory.seen ?? {}
  const shown = memory.shown ?? {}
  const nextSeen = {}
  const nextShown = {}
  const eligible = []
  for (const notice of notifications) {
    nextSeen[notice.id] = true
    if (shown[notice.id] === today) nextShown[notice.id] = today
    if (notice.read || shown[notice.id] === today) continue
    if (onHome && HOME_ATTENTION_TYPES.has(notice.type)) continue
    if (notice.urgent || !seen[notice.id]) eligible.push(notice)
  }
  return { eligible, memory: { seen: nextSeen, shown: nextShown } }
}

// Marca como mostradas hoy las alertas indicadas.
export function rememberShown(memory, ids, today) {
  return { ...memory, shown: { ...(memory.shown ?? {}), ...Object.fromEntries(ids.map((id) => [id, today])) } }
}

export function localDay(now = Date.now()) {
  return new Date(now).toLocaleDateString('en-CA', { timeZone: 'America/Managua' })
}
