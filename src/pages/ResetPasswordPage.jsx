import { CircleAlert, Eye, EyeOff, KeyRound, LoaderCircle, MessageCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { BrandWordmark } from '../components/common/BrandLogo'
import { useAuth } from '../context/AuthContext'
import { invokeAccountAccess } from '../lib/accountAccessApi'
import { whatsappUrl } from '../utils/support'
import { friendlyErrorMessage } from '../utils/errorMessages'

function ResetPasswordPage() {
  const { token: rawToken } = useParams()
  const token = rawToken?.trim() || ''
  const navigate = useNavigate()
  const { signIn, signOut, user } = useAuth()
  const [link, setLink] = useState(null)
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [status, setStatus] = useState('loading')
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    if (!token) {
      setStatus('invalid')
      setError('El enlace está incompleto.')
      return undefined
    }
    invokeAccountAccess({ action: 'reset-preview', token }).then((data) => {
      if (cancelled) return
      setLink(data.link)
      setStatus('ready')
    }).catch((nextError) => {
      if (cancelled) return
      setError(friendlyErrorMessage(nextError))
      setStatus('invalid')
    })
    return () => { cancelled = true }
  }, [token])

  async function submit(event) {
    event.preventDefault()
    setError('')
    if (password !== confirmation) {
      setError('Las contraseñas no coinciden.')
      return
    }
    setStatus('saving')
    try {
      const result = await invokeAccountAccess({ action: 'reset', token, password })
      // Si en este navegador había otra sesión abierta, se cierra antes de entrar.
      if (user) await signOut()
      await signIn({ username: result.username, password })
      navigate('/', { replace: true })
    } catch (nextError) {
      setError(friendlyErrorMessage(nextError, 'No pudimos guardar la nueva contraseña.'))
      setStatus('ready')
    }
  }

  const isInvalid = status === 'invalid'

  return (
    <main className="auth-backdrop auth-backdrop-always flex min-h-dvh flex-col items-center justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] text-cs-ink sm:pb-[max(2rem,env(safe-area-inset-bottom))] sm:pt-[max(2rem,env(safe-area-inset-top))]">
      <div className="mb-5 flex flex-col items-center sm:mb-7 [@media(max-height:700px)]:mb-3">
        <BrandWordmark surface="dark" className="h-[4.5rem] w-auto max-w-[19rem] sm:h-20 sm:max-w-[21rem] [@media(max-height:700px)]:h-14" />
      </div>

      <section className="w-full max-w-md rounded-[1.75rem] bg-cs-surface px-6 py-7 shadow-[0_24px_60px_rgba(0,8,24,0.45)] sm:px-10 sm:py-10 [@media(max-height:700px)]:py-5">
        {isInvalid && <span className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-cs-danger-soft text-cs-danger"><CircleAlert aria-hidden="true" size={25} /></span>}
        <h1 className="text-center text-[1.75rem] font-extrabold leading-tight tracking-tight">{isInvalid ? 'No se puede usar este enlace' : 'Crea una nueva contraseña'}</h1>

        {status === 'loading' && (
          <p role="status" className="flex min-h-40 items-center justify-center gap-3 text-[15px] font-bold text-cs-muted">
            <LoaderCircle aria-hidden="true" className="animate-spin" size={20} />Verificando enlace…
          </p>
        )}

        {isInvalid && (
          <div className="text-center">
            <p role="alert" className="mt-2 text-[15px] leading-6 text-cs-muted">{error}</p>
            <a href={whatsappUrl('Hola, mi enlace para crear una nueva contraseña de ControlShop no funciona. ¿Me envían otro?')} target="_blank" rel="noreferrer" className="mt-5 flex min-h-[3.25rem] w-full items-center justify-center gap-2 rounded-2xl font-extrabold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft"><MessageCircle aria-hidden="true" size={19} />Pedir otro por WhatsApp</a>
            <Link to="/acceder" className="auth-primary mt-6 flex min-h-[3.25rem] w-full items-center justify-center rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover">Ir al inicio de sesión</Link>
          </div>
        )}

        {(status === 'ready' || status === 'saving') && link && (
          <form onSubmit={submit} className="mt-2 space-y-5 [@media(max-height:700px)]:space-y-4">
            <p className="text-center text-[15px] leading-6 text-cs-muted">
              Tus datos se conservan. Solo cambia la contraseña con la que entras.
            </p>
            <p className="flex items-center justify-center gap-1.5 rounded-2xl bg-cs-sunken px-4 py-3 text-sm font-semibold text-cs-muted">
              Tu usuario: <span className="font-extrabold text-cs-ink">{link.username}</span>
            </p>
            {user && (
              <p role="status" className="rounded-2xl bg-cs-accent-soft p-3 text-sm font-semibold leading-6 text-cs-on-accent-soft">
                En este navegador hay otra sesión abierta. Se cerrará al guardar tu nueva contraseña.
              </p>
            )}

            <label className="block text-sm font-bold">Nueva contraseña
              <span className="relative mt-2 block"><input className="auth-input pr-12" type={showPassword ? 'text' : 'password'} minLength="10" maxLength="128" autoComplete="new-password" aria-describedby="reset-password-help" value={password} required onChange={(event) => { setPassword(event.target.value); setError('') }} /><button type="button" onClick={() => setShowPassword((value) => !value)} className="auth-icon-button absolute inset-y-0 right-0 grid w-12 place-items-center rounded-r-2xl text-cs-muted hover:text-cs-ink" aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}>{showPassword ? <EyeOff aria-hidden="true" size={19} /> : <Eye aria-hidden="true" size={19} />}</button></span>
              <span id="reset-password-help" className="mt-2 block text-xs font-medium leading-5 text-cs-muted">Al menos 10 caracteres. Solo tú la conoces: nadie más puede verla.</span>
            </label>
            <label className="block text-sm font-bold">Confirma la contraseña<input className="auth-input mt-2" type={showPassword ? 'text' : 'password'} minLength="10" maxLength="128" autoComplete="new-password" value={confirmation} required onChange={(event) => { setConfirmation(event.target.value); setError('') }} /></label>

            {error && <p role="alert" className="flex gap-2 rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger"><CircleAlert aria-hidden="true" className="shrink-0" size={18} />{error}</p>}
            <button disabled={status === 'saving'} className="auth-primary flex min-h-[3.25rem] w-full items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white transition hover:bg-cs-accent-hover disabled:cursor-not-allowed disabled:opacity-60">{status === 'saving' ? <LoaderCircle aria-hidden="true" className="animate-spin" size={19} /> : <KeyRound aria-hidden="true" size={19} />}{status === 'saving' ? 'Guardando…' : 'Guardar y entrar'}</button>
            <p className="text-center text-xs font-semibold text-cs-muted">Este enlace solo se puede usar una vez.</p>
          </form>
        )}
      </section>
    </main>
  )
}

export default ResetPasswordPage
