import { Check, CircleAlert, Clipboard, KeyRound, LoaderCircle, Send, ShieldAlert } from 'lucide-react'
import { useMemo, useState } from 'react'
import { getSupabaseClient } from '../../../src/lib/supabaseClient'
import { buildPasswordResetMessage, buildPasswordResetUrl } from '../adminAccounts'
import { formatAdminDate } from './AdminUi'

// La persona define su propia contraseña: el administrador nunca la conoce.
function PasswordResetPanel({ account, onCreated }) {
  const [confirming, setConfirming] = useState(false)
  const [isCreating, setIsCreating] = useState(false)
  const [created, setCreated] = useState(null)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState('')
  const customerAppUrl = String(import.meta.env.VITE_CUSTOMER_APP_URL ?? '')
  const resetUrl = useMemo(() => created ? buildPasswordResetUrl(customerAppUrl, created.reset_token) : '', [created, customerAppUrl])
  const message = useMemo(() => created && resetUrl
    ? buildPasswordResetMessage({ url: resetUrl, username: created.username, expiresLabel: formatAdminDate(created.expires_at) })
    : '', [created, resetUrl])

  async function create() {
    setConfirming(false)
    setIsCreating(true)
    setError('')
    setCreated(null)
    try {
      if (!customerAppUrl) throw new Error('Falta configurar VITE_CUSTOMER_APP_URL en el portal administrativo.')
      const { data, error: nextError } = await getSupabaseClient().rpc('admin_create_password_reset_link', {
        p_user_id: account.userId,
        p_expires_in_hours: 24,
      })
      if (nextError) throw nextError
      setCreated(data?.[0] ?? null)
      onCreated?.()
    } catch (nextError) {
      setError(nextError?.message || 'No pudimos crear el enlace.')
    } finally {
      setIsCreating(false)
    }
  }

  async function copy(kind, text) {
    await navigator.clipboard.writeText(text)
    setCopied(kind)
    window.setTimeout(() => setCopied(''), 2000)
  }

  return (
    <section aria-labelledby="password-reset-heading" className="rounded-2xl bg-white p-5 shadow-soft ring-1 ring-slate-100">
      <h2 id="password-reset-heading" className="text-lg font-extrabold text-slate-950">Recuperar acceso</h2>
      <p className="mt-1 text-sm font-medium leading-6 text-slate-500">
        Si la persona olvidó su contraseña, crea un enlace de un solo uso para que defina una nueva. Vence en 24 horas, reemplaza cualquier enlace anterior y cierra las sesiones abiertas al usarse. Sus datos no cambian.
      </p>

      {created && message ? (
        <div className="mt-4 rounded-xl bg-emerald-50 p-4 ring-1 ring-emerald-200">
          <p className="text-xs font-extrabold uppercase tracking-wide text-emerald-800">Mensaje listo para enviar</p>
          <div className="mt-2 whitespace-pre-line rounded-xl [overflow-wrap:anywhere] bg-white p-4 text-sm font-medium leading-6 text-slate-700 ring-1 ring-emerald-200">{message}</div>
          <button type="button" onClick={() => copy('message', message)} className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 font-extrabold text-white hover:bg-emerald-800">{copied === 'message' ? <Check size={18} /> : <Send size={18} />}{copied === 'message' ? 'Mensaje copiado' : 'Copiar mensaje para el cliente'}</button>
          <button type="button" onClick={() => copy('link', resetUrl)} className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-white px-4 font-extrabold text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100">{copied === 'link' ? <Check size={18} /> : <Clipboard size={18} />}{copied === 'link' ? 'Enlace copiado' : 'Copiar solo el enlace'}</button>
          <p className="mt-3 text-xs font-bold text-emerald-800">Por seguridad, este enlace no volverá a mostrarse. Si se pierde, crea otro.</p>
        </div>
      ) : (
        <button type="button" disabled={isCreating} onClick={() => setConfirming(true)} className="mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-950 px-5 text-sm font-extrabold text-white hover:bg-brand-900 disabled:opacity-60 sm:w-auto">{isCreating ? <LoaderCircle className="animate-spin" size={18} /> : <KeyRound size={18} />}Crear enlace para nueva contraseña</button>
      )}
      {error && <p role="alert" className="mt-3 flex gap-2 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700"><CircleAlert className="shrink-0" size={18} />{error}</p>}

      {confirming && (
        <div role="presentation" className="fixed inset-0 z-50 grid place-items-center bg-slate-950/70 p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="confirm-password-reset" className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <span className="grid size-12 place-items-center rounded-xl bg-amber-50 text-amber-800"><ShieldAlert size={23} /></span>
            <h2 id="confirm-password-reset" className="mt-4 text-xl font-extrabold text-slate-950">¿Crear enlace de nueva contraseña?</h2>
            <p className="mt-2 text-sm font-medium leading-6 text-slate-600">Envíalo solo a la persona responsable de <strong>{account.displayName || 'esta cuenta'}</strong>, por un canal que confirmes que es suyo. Quien abra el enlace podrá entrar a la cuenta. La acción quedará registrada.</p>
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" onClick={() => setConfirming(false)} className="min-h-11 rounded-xl px-4 text-sm font-extrabold text-slate-700 hover:bg-slate-100">Cancelar</button><button type="button" onClick={create} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-950 px-4 text-sm font-extrabold text-white">Crear enlace</button></div>
          </section>
        </div>
      )}
    </section>
  )
}

export default PasswordResetPanel
