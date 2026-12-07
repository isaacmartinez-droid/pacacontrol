import { Eye, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { getSupabaseClient } from '../../lib/supabaseClient'

const NOTICE_WINDOW_DAYS = 7
const dismissedKey = (userId) => `controlshop:support-notice-dismissed:${userId}`

function readDismissed(userId) {
  try { return JSON.parse(window.localStorage.getItem(dismissedKey(userId)) ?? '[]') } catch { return [] }
}

// Transparencia del modo soporte: el negocio ve cuándo y por qué el equipo
// revisó su cuenta en solo lectura. No se muestra qué administrador fue.
function SupportAccessNotice() {
  const { user } = useAuth()
  const [session, setSession] = useState(null)

  useEffect(() => {
    if (!user?.id) return undefined
    let cancelled = false
    const since = new Date(Date.now() - NOTICE_WINDOW_DAYS * 86400000).toISOString()
    getSupabaseClient().from('support_sessions')
      .select('id, reason, started_at')
      .gte('started_at', since)
      .order('started_at', { ascending: false })
      .limit(5)
      .then(({ data, error }) => {
        // Si la migración aún no existe en este entorno, no se muestra nada.
        if (cancelled || error) return
        const dismissed = readDismissed(user.id)
        setSession((data ?? []).find((item) => !dismissed.includes(item.id)) ?? null)
      })
    return () => { cancelled = true }
  }, [user?.id])

  if (!session) return null

  function dismiss() {
    try {
      const next = [...readDismissed(user.id), session.id].slice(-20)
      window.localStorage.setItem(dismissedKey(user.id), JSON.stringify(next))
    } catch { /* sin almacenamiento: se oculta solo en esta visita */ }
    setSession(null)
  }

  const date = new Intl.DateTimeFormat('es-NI', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Managua' }).format(new Date(session.started_at))
  return (
    <aside role="status" className="border-b border-cs-line bg-cs-accent-soft px-4 py-3 text-cs-ink sm:px-6 lg:px-8">
      <div className="mx-auto flex w-full max-w-[96rem] items-start gap-3 text-sm font-semibold leading-6">
        <Eye className="mt-0.5 shrink-0" size={19} />
        <p className="min-w-0 flex-1 break-words">
          El equipo de soporte de ControlShop revisó tu cuenta en <strong>solo lectura</strong> el {date.replace(/\.$/, '')}. Motivo: {session.reason}
        </p>
        <button type="button" onClick={dismiss} aria-label="Ocultar aviso de soporte" className="-my-1.5 grid size-11 shrink-0 place-items-center rounded-full hover:bg-white/60"><X aria-hidden="true" size={18} /></button>
      </div>
    </aside>
  )
}

export default SupportAccessNotice
