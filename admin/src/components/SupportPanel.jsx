import { CircleAlert, Eye, LoaderCircle } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { listSupportSessions, startSupportSession } from '../supportApi'
import { SUPPORT_REASON_MAX, validateSupportReason } from '../supportMode'
import { formatAdminDate } from './AdminUi'

function sessionStatus(session) {
  if (session.isOpen) return { label: 'Abierta', className: 'bg-emerald-50 text-emerald-800' }
  if (session.endedAt && new Date(session.endedAt) < new Date(session.expiresAt)) return { label: 'Cerrada', className: 'bg-slate-100 text-slate-700' }
  return { label: 'Vencida', className: 'bg-slate-100 text-slate-700' }
}

function SupportPanel({ account }) {
  const navigate = useNavigate()
  const [reason, setReason] = useState('')
  const [touched, setTouched] = useState(false)
  const [isStarting, setIsStarting] = useState(false)
  const [error, setError] = useState('')
  const [sessions, setSessions] = useState([])
  const [historyError, setHistoryError] = useState('')

  const loadHistory = useCallback(async () => {
    try {
      setSessions(await listSupportSessions(account.userId))
      setHistoryError('')
    } catch (nextError) {
      setHistoryError(nextError?.message || 'No pudimos cargar el historial de soporte.')
    }
  }, [account.userId])

  useEffect(() => { loadHistory() }, [loadHistory])

  const validation = validateSupportReason(reason)

  async function start(event) {
    event.preventDefault()
    setTouched(true)
    if (validation) return
    setIsStarting(true)
    setError('')
    try {
      const session = await startSupportSession(account.userId, reason)
      navigate(`/cuentas/${account.userId}/soporte/${session.id}`, { state: { expiresAt: session.expiresAt } })
    } catch (nextError) {
      setError(nextError?.message || 'No pudimos abrir el modo soporte.')
      setIsStarting(false)
    }
  }

  return (
    <section aria-labelledby="support-heading" className="rounded-2xl bg-white p-5 shadow-soft ring-1 ring-slate-100">
      <h2 id="support-heading" className="text-lg font-extrabold text-slate-950">Modo soporte</h2>
      <p className="mt-1 text-sm font-medium leading-6 text-slate-500">
        Consulta los datos del negocio en <strong>solo lectura</strong> durante 30 minutos. Cada consulta queda registrada.
      </p>
      <form className="mt-4 grid gap-3" onSubmit={start}>
        <label className="text-xs font-extrabold uppercase tracking-wide text-slate-500">
          Motivo de la revisión
          <textarea
            value={reason}
            maxLength={SUPPORT_REASON_MAX}
            rows={3}
            onChange={(event) => { setReason(event.target.value); setError('') }}
            onBlur={() => setTouched(true)}
            placeholder="Ejemplo: El negocio reporta que un saldo de cliente no coincide."
            className="sale-input mt-2 min-h-24 resize-y normal-case"
          />
        </label>
        <p className="rounded-xl bg-amber-50 p-3 text-xs font-bold leading-5 text-amber-900">
          El negocio verá en su aplicación la fecha y este motivo. No verá qué administrador hizo la revisión.
        </p>
        {touched && validation && <p className="text-xs font-bold text-red-700">{validation}</p>}
        {error && <p role="alert" className="flex gap-2 rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700"><CircleAlert className="shrink-0" size={18} />{error}</p>}
        <button type="submit" disabled={isStarting} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-950 px-5 text-sm font-extrabold text-white disabled:opacity-60">
          {isStarting ? <LoaderCircle className="animate-spin" size={18} /> : <Eye size={18} />}
          Abrir modo soporte
        </button>
      </form>

      <h3 className="mt-6 text-sm font-extrabold text-slate-900">Revisiones anteriores</h3>
      {historyError && <p className="mt-2 text-sm font-semibold text-red-700">{historyError}</p>}
      {!historyError && sessions.length === 0 && <p className="mt-2 text-sm font-medium text-slate-500">Esta cuenta no tiene revisiones de soporte.</p>}
      {sessions.length > 0 && (
        <ul className="mt-3 divide-y divide-slate-100">
          {sessions.map((session) => {
            const status = sessionStatus(session)
            return (
              <li key={session.id} className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-extrabold text-slate-900">{formatAdminDate(session.startedAt)} · {session.adminName}</p>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-extrabold ${status.className}`}>{status.label}</span>
                </div>
                <p className="mt-1 break-words text-sm font-medium text-slate-600">{session.reason}</p>
                <p className="mt-1 text-xs font-semibold text-slate-400">{session.accessCount} {session.accessCount === 1 ? 'consulta registrada' : 'consultas registradas'}</p>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

export default SupportPanel
