import { CircleAlert, Eye, EyeOff, KeyRound, LoaderCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { BrandWordmark } from '../components/common/BrandLogo'
import { useAuth } from '../context/AuthContext'
import { getSupabaseClient } from '../lib/supabaseClient'

function ActivateAccountPage() {
  const [searchParams] = useSearchParams()
  const { token: pathToken } = useParams()
  const navigate = useNavigate()
  const { signIn, user } = useAuth()
  // /activar?token=... se conserva para invitaciones ya emitidas.
  const token = pathToken?.trim() || searchParams.get('token')?.trim() || ''
  const [invitation, setInvitation] = useState(null)
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [acceptedLegal, setAcceptedLegal] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [status, setStatus] = useState('loading')
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    if (!token) {
      setStatus('invalid')
      setError('El enlace de activación está incompleto.')
      return undefined
    }
    invokeActivation({ action: 'preview', token }).then((data) => {
      if (cancelled) return
      setInvitation(data.invitation)
      setStatus('ready')
    }).catch((nextError) => {
      if (cancelled) return
      setError(nextError.message)
      setStatus('invalid')
    })
    return () => { cancelled = true }
  }, [token])

  useEffect(() => {
    if (user && status !== 'activating') navigate('/', { replace: true })
  }, [navigate, status, user])

  async function submit(event) {
    event.preventDefault()
    setError('')
    if (password !== confirmation) {
      setError('Las contraseñas no coinciden.')
      return
    }
    setStatus('activating')
    try {
      const result = await invokeActivation({ action: 'activate', token, password, acceptedLegal })
      await signIn({ username: result.username, password })
      navigate('/configurar-negocio', { replace: true })
    } catch (nextError) {
      setError(nextError.message || 'No pudimos activar la cuenta.')
      setStatus('ready')
    }
  }

  return (
    <main className="auth-backdrop auth-backdrop-always flex min-h-dvh flex-col items-center justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] text-cs-ink sm:pb-[max(2rem,env(safe-area-inset-bottom))] sm:pt-[max(2rem,env(safe-area-inset-top))]">
      <div className="mb-5 flex flex-col items-center sm:mb-7 [@media(max-height:700px)]:mb-3">
        <p className="text-lg font-semibold leading-6 text-cs-on-panel-muted">Bienvenido a</p>
        <BrandWordmark surface="dark" className="-mt-1 h-[4.5rem] w-auto max-w-[19rem] sm:h-20 sm:max-w-[21rem] [@media(max-height:700px)]:h-14" />
      </div>

      <section className="w-full max-w-md rounded-[1.75rem] bg-cs-surface px-6 py-7 shadow-[0_24px_60px_rgba(0,8,24,0.45)] sm:px-10 sm:py-10 [@media(max-height:700px)]:py-5">
        {status === 'invalid' && <span className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-cs-danger-soft text-cs-danger"><CircleAlert aria-hidden="true" size={25} /></span>}
        <h1 className="text-center text-[1.75rem] font-extrabold leading-tight tracking-tight">{status === 'invalid' ? 'No se puede usar este enlace' : 'Activa tu cuenta'}</h1>

        {status === 'loading' && (
          <p role="status" className="flex min-h-40 items-center justify-center gap-3 text-[15px] font-bold text-cs-muted">
            <LoaderCircle aria-hidden="true" className="animate-spin" size={20} />Verificando invitación…
          </p>
        )}

        {status === 'invalid' && (
          <div className="text-center">
            <p role="alert" className="mt-2 text-[15px] leading-6 text-cs-muted">{error}</p>
            <Link to="/acceder" className="auth-primary mt-6 flex min-h-[3.25rem] w-full items-center justify-center rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover">Ir al inicio de sesión</Link>
          </div>
        )}

        {(status === 'ready' || status === 'activating') && invitation && (
          <form onSubmit={submit} className="mt-2 space-y-5 [@media(max-height:700px)]:space-y-4">
            <p className="text-center text-[15px] leading-6 text-cs-muted">
              Hola, <strong className="font-bold text-cs-ink">{invitation.owner_name}</strong>. Crea tu contraseña para entrar.
            </p>
            <p className="flex items-center justify-center gap-1.5 rounded-2xl bg-cs-sunken px-4 py-3 text-sm font-semibold text-cs-muted">
              Tu usuario: <span className="font-extrabold text-cs-ink">{invitation.username}</span>
            </p>

            <label className="block text-sm font-bold">Crea tu contraseña
              <span className="relative mt-2 block"><input className="auth-input pr-12" type={showPassword ? 'text' : 'password'} minLength="10" maxLength="128" autoComplete="new-password" aria-describedby="password-help" value={password} required onChange={(event) => { setPassword(event.target.value); setError('') }} /><button type="button" onClick={() => setShowPassword((value) => !value)} className="auth-icon-button absolute inset-y-0 right-0 grid w-12 place-items-center rounded-r-2xl text-cs-muted hover:text-cs-ink" aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}>{showPassword ? <EyeOff aria-hidden="true" size={19} /> : <Eye aria-hidden="true" size={19} />}</button></span>
              <span id="password-help" className="mt-2 block text-xs font-medium leading-5 text-cs-muted">Al menos 10 caracteres. Solo tú la conoces: nadie más puede verla.</span>
            </label>
            <label className="block text-sm font-bold">Confirma tu contraseña<input className="auth-input mt-2" type={showPassword ? 'text' : 'password'} minLength="10" maxLength="128" autoComplete="new-password" value={confirmation} required onChange={(event) => { setConfirmation(event.target.value); setError('') }} /></label>

            <label className="flex items-start gap-3 rounded-2xl bg-cs-sunken p-4 text-sm font-semibold leading-6"><input type="checkbox" checked={acceptedLegal} required onChange={(event) => setAcceptedLegal(event.target.checked)} className="mt-1 size-5 shrink-0 accent-cs-accent" /><span>Acepto los <Link to="/legal" target="_blank" rel="noreferrer" className="font-bold text-cs-accent underline underline-offset-2">términos de uso y la política de privacidad</Link>.</span></label>

            {error && <p role="alert" className="flex gap-2 rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger"><CircleAlert aria-hidden="true" className="shrink-0" size={18} />{error}</p>}
            <button disabled={status === 'activating'} className="auth-primary flex min-h-[3.25rem] w-full items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white transition hover:bg-cs-accent-hover disabled:cursor-not-allowed disabled:opacity-60">{status === 'activating' ? <LoaderCircle aria-hidden="true" className="animate-spin" size={19} /> : <KeyRound aria-hidden="true" size={19} />}{status === 'activating' ? 'Preparando tu cuenta…' : 'Activar y configurar mi negocio'}</button>
            <p className="text-center text-xs font-semibold text-cs-muted">Este enlace solo se puede usar una vez.</p>
          </form>
        )}
      </section>
    </main>
  )
}

async function invokeActivation(body) {
  const { data, error } = await getSupabaseClient().functions.invoke('activate-account', { body })
  if (!error) return data
  let message = error.message
  try {
    const payload = await error.context?.json()
    if (payload?.error) message = payload.error
  } catch { /* La respuesta no incluía JSON. */ }
  throw new Error(message || 'No pudimos comunicarnos con el servicio de activación.')
}

export default ActivateAccountPage
