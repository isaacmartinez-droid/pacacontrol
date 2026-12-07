import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { BellRing, X } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { useAlerts } from '../../context/AlertsContext'
import { useAuth } from '../../context/AuthContext'
import { planAlertBanners } from '../../utils/alertBanners'
import { isCaptureScreen } from '../../utils/touch'

const phone = window.matchMedia('(max-width: 639px)')
const watchPhone = (listener) => {
  phone.addEventListener('change', listener)
  return () => phone.removeEventListener('change', listener)
}

export default function AlertBanners() {
  const { notifications, markAsRead, isLoading, error } = useAlerts()
  const { user } = useAuth()
  const key = `pacacontrol:banners:v1:${user?.id}`
  const presented = useRef(null)
  const [queue, setQueue] = useState([])
  const [paused, setPaused] = useState(false)
  const isPhone = useSyncExternalStore(watchPhone, () => phone.matches)
  // En pantallas de captura los avisos esperan en la cola.
  const isCapturing = isCaptureScreen(useLocation().pathname)
  const [isPageVisible, setVisible] = useState(() => document.visibilityState === 'visible')
  const visible = isPageVisible && !isCapturing
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  useEffect(() => {
    if (!visible || isLoading || error) return
    if (!presented.current) {
      try {
        const saved = JSON.parse(sessionStorage.getItem(key))
        presented.current = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
      } catch { presented.current = {} }
    }
    const plan = planAlertBanners(notifications, presented.current)
    presented.current = plan.presented
    try { sessionStorage.setItem(key, JSON.stringify(plan.presented)) } catch { /* Deduplicación en memoria. */ }
    setQueue((previous) => {
      const active = previous.filter((notice) => notifications.some((item) => item.id === notice.id && item.revision === notice.revision && !item.read))
      return [...active, ...plan.fresh]
    })
  }, [notifications, isLoading, error, key, visible])

  const dismiss = (id) => setQueue((current) => current.filter((item) => item.id !== id))
  useEffect(() => { if (!queue.length) setPaused(false) }, [queue.length])
  useEffect(() => {
    if (!visible || paused || !queue.length) return undefined
    const shown = new Set(queue.slice(0, 3).map((notice) => notice.id))
    const timer = window.setTimeout(() => setQueue((current) => current.filter((notice) => !shown.has(notice.id))), 15000)
    return () => window.clearTimeout(timer)
  }, [queue, paused, visible])
  if (!queue.length || isCapturing) return null
  if (isPhone) {
    const [notice] = queue
    return <aside aria-label="Avisos en pantalla" className="alert-strip fixed inset-x-3 z-[70]">
      <div role="status" className="flex items-center gap-1 rounded-2xl bg-cs-panel pl-4 text-white shadow-2xl">
        <Link to={queue.length > 1 ? '/alertas' : notice.to} onClick={() => { if (queue.length === 1) markAsRead(notice.id); setQueue([]) }} className="flex min-h-14 min-w-0 flex-1 items-center gap-3">
          <BellRing aria-hidden="true" className="shrink-0" size={18} />
          <span className="min-w-0"><span className="block truncate text-sm font-bold">{notice.title}</span><span className="block text-xs text-cs-on-panel-muted">{queue.length > 1 ? `Ver ${queue.length} avisos` : notice.action}</span></span>
        </Link>
        <button type="button" aria-label={`Cerrar aviso: ${notice.title}`} onClick={() => setQueue([])} className="grid size-12 shrink-0 place-items-center"><X aria-hidden="true" size={18} /></button>
      </div>
    </aside>
  }
  return <aside aria-label="Avisos en pantalla" onPointerEnter={() => setPaused(true)} onPointerLeave={() => setPaused(false)} onFocusCapture={() => setPaused(true)} onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false) }} className="fixed inset-x-3 bottom-24 z-[70] space-y-3 sm:left-auto sm:right-5 sm:w-96 lg:bottom-5">
    <div aria-live="polite" aria-relevant="additions" className="max-h-[60vh] space-y-3 overflow-y-auto">
      {queue.slice(0, 3).map((notice) => <section key={`${notice.id}:${notice.revision}`} role="status" className="rounded-2xl border border-white/15 bg-cs-panel p-4 text-white shadow-2xl">
        <div className="flex items-center justify-between gap-3"><span className="flex items-center gap-2 text-xs font-bold text-cs-on-panel-muted"><BellRing aria-hidden="true" size={17} />Aviso del negocio</span><button type="button" aria-label={`Cerrar aviso: ${notice.title}`} onClick={() => dismiss(notice.id)} className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-white/10"><X aria-hidden="true" size={18} /></button></div>
        <p className="mt-1 break-words text-sm font-extrabold">{notice.title}</p>
        <p className="mt-2 break-words text-[13px] leading-5 text-cs-on-panel-muted">{notice.description}</p>
        <Link to={notice.to} onClick={() => { markAsRead(notice.id); dismiss(notice.id) }} className="mt-3 inline-flex min-h-10 items-center rounded-lg bg-white/10 px-3 text-xs font-bold hover:bg-white/20">{notice.action}</Link>
      </section>)}
    </div>
    {queue.length > 3 && <Link to="/alertas" className="block rounded-2xl bg-cs-surface p-3 text-center text-[13px] font-bold text-cs-accent shadow-lg">Hay {queue.length - 3} avisos más. Ver todas las alertas</Link>}
  </aside>
}
