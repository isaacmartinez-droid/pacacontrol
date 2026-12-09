import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Bell, CheckCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAlerts } from '../../context/AlertsContext'
import AlertItem from '../common/AlertItem'

function Topbar({ eyebrow, title, description, backTo, actions }) {
  const [showNotifications, setShowNotifications] = useState(false)
  const { notifications, unreadCount, markAsRead, markAllAsRead, isLoading, error } = useAlerts()
  const notificationRef = useRef(null)
  const bellRef = useRef(null)

  useEffect(() => {
    if (!showNotifications) return undefined
    function closeOnOutsideClick(event) {
      if (!notificationRef.current?.contains(event.target)) setShowNotifications(false)
    }
    function closeOnEscape(event) {
      if (event.key === 'Escape') {
        setShowNotifications(false)
        bellRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [showNotifications])

  return (
    <header className="relative z-30 bg-cs-canvas text-cs-ink">
      <div className="page-frame px-4 pb-2 pt-[max(1rem,env(safe-area-inset-top))] sm:px-5 md:px-8 md:pt-6 xl:px-10">
        <div className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            {backTo && (
              <Link to={backTo} aria-label="Regresar" title="Regresar" className="topbar-button grid size-12 shrink-0 place-items-center rounded-full bg-cs-surface text-cs-ink shadow-cs-card transition hover:bg-cs-sunken active:scale-95">
                <ArrowLeft aria-hidden="true" size={20} />
              </Link>
            )}
            <div className="min-w-0">
              {eyebrow && <p className="text-[13px] font-semibold leading-5 text-cs-muted first-letter:uppercase">{eyebrow}</p>}
              <h1 className="line-clamp-2 break-words focus:outline-none text-[1.375rem] font-extrabold leading-7 tracking-tight md:text-2xl">{title}</h1>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
          {actions}
          <div ref={notificationRef} className="relative shrink-0">
            <button
              ref={bellRef}
              type="button"
              aria-label={`${showNotifications ? 'Cerrar' : 'Ver'} alertas${unreadCount ? `, ${unreadCount} sin leer` : ''}`}
              aria-expanded={showNotifications}
              aria-controls="notifications-panel"
              onClick={() => setShowNotifications((open) => !open)}
              className="topbar-button relative grid size-12 place-items-center rounded-full bg-cs-surface text-cs-ink shadow-cs-card transition hover:bg-cs-sunken active:scale-95"
            >
              <Bell aria-hidden="true" size={21} />
              {unreadCount > 0 && <span className="absolute -right-0.5 -top-0.5 grid min-w-5 place-items-center rounded-full bg-cs-danger px-1 text-[0.68rem] font-extrabold leading-5 text-white ring-2 ring-cs-canvas">{unreadCount > 99 ? '99+' : unreadCount}</span>}
            </button>

            {showNotifications && (
              <section id="notifications-panel" aria-label="Alertas del negocio" className="absolute right-0 top-[calc(100%+0.75rem)] w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-3xl bg-cs-surface text-cs-ink shadow-[0_12px_32px_rgba(11,27,58,0.18)] ring-1 ring-cs-line">
                <div className="flex items-center justify-between gap-3 border-b border-cs-line px-4 py-3.5">
                  <div>
                    <h2 className="text-[15px] font-extrabold">Alertas del negocio</h2>
                    <p className="mt-0.5 text-xs text-cs-muted">{notifications.length} activas · {unreadCount} sin leer</p>
                  </div>
                  {unreadCount > 0 && (
                    <button type="button" onClick={markAllAsRead} className="topbar-button inline-flex min-h-10 items-center gap-1 rounded-xl px-2 text-xs font-bold text-cs-accent hover:bg-cs-accent-soft">
                      <CheckCheck aria-hidden="true" size={15} /> Leer todas
                    </button>
                  )}
                </div>
                {error && <p role="status" className="bg-amber-50 px-4 py-3 text-xs text-amber-900">No pudimos actualizar las alertas. Los datos pueden estar desactualizados.</p>}
                {isLoading ? <p role="status" className="p-5 text-sm text-cs-muted">Revisando tu negocio…</p> : (
                  notifications.length > 0 ? (
                    <ul className="max-h-80 divide-y divide-cs-line overflow-y-auto">
                      {notifications.slice(0, 5).map((notification) => (
                        <li key={notification.id}>
                          <AlertItem notification={notification} onOpen={() => { markAsRead(notification.id); setShowNotifications(false) }} />
                        </li>
                      ))}
                    </ul>
                  ) : !error && <p className="p-5 text-sm leading-6 text-cs-muted">No hay alertas activas según tus límites actuales.</p>
                )}
                <Link to="/alertas" onClick={() => setShowNotifications(false)} className="flex min-h-12 items-center justify-center border-t border-cs-line px-4 text-sm font-bold text-cs-accent hover:bg-cs-accent-soft">Ver todas y configurar límites</Link>
              </section>
            )}
          </div>
          </div>
        </div>
        {description && <p className="mt-2 max-w-2xl text-sm leading-6 text-cs-muted">{description}</p>}
      </div>
    </header>
  )
}

export default Topbar
