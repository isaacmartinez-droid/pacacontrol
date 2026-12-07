import { useEffect, useRef, useState } from 'react'
import { BellRing, X } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { useAlerts } from '../../context/AlertsContext'
import { useAuth } from '../../context/AuthContext'
import { HOME_ATTENTION_TYPES, localDay, planAlertBanners, rememberShown } from '../../utils/alertBanners'
import { isCaptureScreen } from '../../utils/touch'

function readMemory(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key))
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
  } catch { return {} }
}

function writeMemory(key, memory) {
  try { localStorage.setItem(key, JSON.stringify(memory)) } catch { /* Solo en memoria. */ }
}

// Un solo aviso a la vez, compacto. Si hay más, enlaza a Alertas.
export default function AlertBanners() {
  const { notifications, markAsRead, isLoading, error } = useAlerts()
  const { user } = useAuth()
  const key = `controlshop:banners:v2:${user?.id}`
  const memory = useRef(null)
  const [queue, setQueue] = useState([])
  const [paused, setPaused] = useState(false)
  const [drag, setDrag] = useState(null)
  const { pathname } = useLocation()
  const onHome = pathname === '/'
  // En pantallas de captura los avisos esperan.
  const isCapturing = isCaptureScreen(pathname)
  const [isPageVisible, setVisible] = useState(() => document.visibilityState === 'visible')
  const visible = isPageVisible && !isCapturing

  useEffect(() => {
    const update = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])

  useEffect(() => {
    if (!visible || isLoading || error) return
    if (!memory.current) memory.current = readMemory(key)
    const today = localDay()
    const plan = planAlertBanners(notifications, memory.current, { today, onHome })
    memory.current = plan.memory
    writeMemory(key, memory.current)
    setQueue((previous) => {
      const active = previous.filter((notice) => notifications.some((item) => item.id === notice.id && !item.read))
        .filter((notice) => !(onHome && HOME_ATTENTION_TYPES.has(notice.type)))
      const known = new Set(active.map((notice) => notice.id))
      return [...active, ...plan.eligible.filter((notice) => !known.has(notice.id))]
    })
  }, [notifications, isLoading, error, key, visible, onHome])

  // Lo que se muestra cuenta como visto hoy; no vuelve hasta mañana.
  const [current] = queue
  useEffect(() => {
    if (!current || !visible || !memory.current) return
    memory.current = rememberShown(memory.current, [current.id], localDay())
    writeMemory(key, memory.current)
  }, [current, visible, key])

  const closeAll = () => {
    if (memory.current) {
      memory.current = rememberShown(memory.current, queue.map((notice) => notice.id), localDay())
      writeMemory(key, memory.current)
    }
    setQueue([])
    setDrag(null)
  }

  useEffect(() => { if (!queue.length) setPaused(false) }, [queue.length])
  useEffect(() => {
    if (!visible || paused || !queue.length) return undefined
    const timer = window.setTimeout(closeAll, 15000)
    return () => window.clearTimeout(timer)
  })

  if (!current || isCapturing) return null
  const more = queue.length - 1
  const offset = drag ? drag.x - drag.start : 0

  return (
    <aside
      aria-label="Aviso del negocio"
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false) }}
      className="alert-strip fixed inset-x-3 z-[70] sm:inset-x-auto sm:right-5 sm:w-[360px] lg:bottom-5"
    >
      <div
        role="status"
        aria-live="polite"
        onPointerDown={(event) => { if (event.pointerType !== 'mouse') setDrag({ start: event.clientX, x: event.clientX }) }}
        onPointerMove={(event) => { if (drag) setDrag({ ...drag, x: event.clientX }) }}
        onPointerUp={() => { if (Math.abs(offset) > 80) closeAll(); else setDrag(null) }}
        onPointerCancel={() => setDrag(null)}
        style={offset ? { transform: `translateX(${offset}px)`, opacity: Math.max(0.3, 1 - Math.abs(offset) / 240) } : undefined}
        className="flex touch-pan-y items-start gap-3 rounded-2xl bg-cs-panel py-2 pl-4 pr-1 text-white shadow-2xl ring-1 ring-white/10"
      >
        <BellRing aria-hidden="true" className="mt-2.5 shrink-0 text-cs-on-panel-muted" size={18} />
        <div className="min-w-0 flex-1 py-1.5">
          <p className="truncate text-sm font-extrabold">{current.title}</p>
          <p className="truncate text-[13px] leading-5 text-cs-on-panel-muted">{current.description}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[13px] font-bold">
            <Link to={current.to} onClick={() => { markAsRead(current.id); closeAll() }} className="inline-flex min-h-11 items-center text-white underline-offset-2 hover:underline focus:outline-none focus-visible:rounded focus-visible:ring-2 focus-visible:ring-white">{current.action}</Link>
            {more > 0 && <Link to="/alertas" onClick={closeAll} className="inline-flex min-h-11 items-center text-cs-on-panel-muted underline-offset-2 hover:text-white hover:underline focus:outline-none focus-visible:rounded focus-visible:ring-2 focus-visible:ring-white">y {more} {more === 1 ? 'aviso más' : 'avisos más'}</Link>}
          </p>
        </div>
        <button type="button" aria-label={`Cerrar aviso: ${current.title}`} onClick={closeAll} className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"><X aria-hidden="true" size={18} /></button>
      </div>
    </aside>
  )
}
