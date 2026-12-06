import { useMemo, useState } from 'react'
import { Boxes, CircleAlert, Eye, EyeOff, LoaderCircle, LockKeyhole, MessageCircle, ReceiptText, TrendingUp, UserPlus, Wallet } from 'lucide-react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { BrandWordmark } from '../components/common/BrandLogo'
import { useAuth } from '../context/AuthContext'
import { friendlyErrorMessage } from '../utils/errorMessages'
import { whatsappUrl } from '../utils/support'

function AuthPage() {
  const { isConfigured, isLoading, isProfileLoading, isPublicSignupEnabled, requiresSignupAccessCode, signIn, signUp, user } = useAuth()
  const location = useLocation()
  const [isRegistering, setIsRegistering] = useState(false)
  const [form, setForm] = useState({ username: '', firstName: '', lastName: '', password: '', accessCode: '', acceptedLegal: false })
  const [showPassword, setShowPassword] = useState(false)
  const [showRecoveryHelp, setShowRecoveryHelp] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const destination = location.state?.from || '/'
  const generatedUsername = useMemo(
    () => buildUsername(form.firstName, form.lastName),
    [form.firstName, form.lastName],
  )

  if (user && isProfileLoading) {
    return (
      <main className="grid min-h-dvh place-items-center bg-cs-canvas px-4 text-center text-[15px] font-semibold text-cs-muted">
        Verificando tu acceso…
      </main>
    )
  }

  if (user) return <Navigate to={destination} replace />

  function update(field, value) {
    setForm((current) => ({ ...current, [field]: value }))
    setError('')
    setMessage('')
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    setMessage('')
    setIsSubmitting(true)

    try {
      if (isRegistering) {
        const data = await signUp({ ...form, username: generatedUsername })
        setMessage(
          data.session
            ? 'Cuenta creada. Ya puedes comenzar a registrar tu inventario.'
            : 'Cuenta creada, pero Supabase requiere confirmación. Desactiva Confirm email para usar usuarios sin correo.',
        )
      } else {
        await signIn(form)
      }
    } catch (nextError) {
      setError(getAuthErrorMessage(nextError, isRegistering))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="auth-backdrop flex min-h-dvh flex-col items-center justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] text-cs-ink sm:pb-[max(2rem,env(safe-area-inset-bottom))] sm:pt-[max(2rem,env(safe-area-inset-top))] lg:p-6">
      {/* Teléfono y tablet: fondo oscuro con degradado, logo blanco y el formulario en una tarjeta.
          Computadora: formulario a la izquierda y beneficios a la derecha. */}
      <div className="mb-5 flex flex-col items-center sm:mb-7 lg:hidden [@media(max-height:700px)]:mb-3">
        <p className="text-lg font-semibold leading-6 text-cs-on-panel-muted">Bienvenido a</p>
        <BrandWordmark surface="dark" className="-mt-1 h-[4.5rem] w-auto max-w-[19rem] sm:h-20 sm:max-w-[21rem] [@media(max-height:700px)]:h-14" />
      </div>
      <div className="w-full max-w-md overflow-hidden rounded-[1.75rem] bg-cs-surface shadow-[0_24px_60px_rgba(0,8,24,0.45)] lg:grid lg:min-h-[40rem] lg:max-w-6xl lg:grid-cols-2 lg:rounded-[2rem] lg:shadow-cs-card">
        <section className="flex flex-col px-6 py-7 sm:px-10 sm:py-10 lg:px-16 lg:py-12 [@media(max-height:700px)]:py-5">
          <h1 className="sr-only">ControlShop</h1>

          <div className="mx-auto w-full max-w-sm lg:my-auto">
            {/* La imagen trae margen transparente: en computadora se compensa para alinear con el formulario. */}
            <BrandWordmark surface="light" className="mb-10 ml-[-1rem] hidden h-14 w-auto max-w-[16rem] lg:block" />
            {!isConfigured ? (
              <p className="rounded-2xl bg-amber-50 p-4 text-sm leading-6 text-amber-900">
                Falta configurar la clave publicable de Supabase en <code>.env.local</code>. Guarda el archivo y reinicia Vite.
              </p>
            ) : (
              <>
                <h2 className="text-center text-[1.75rem] font-extrabold leading-tight tracking-tight lg:text-left">
                  {/* En teléfono y tablet el saludo ya está arriba ("Bienvenido a ControlShop"): no se repite. */}
                  {isRegistering ? 'Crea tu cuenta' : <><span className="lg:hidden">Inicia sesión</span><span className="hidden lg:inline">Bienvenido de nuevo</span></>}
                </h2>
                <p className="mt-2 text-center text-[15px] leading-6 text-cs-muted lg:text-left">{isRegistering ? 'Escribe tu nombre y apellido; generaremos tu usuario automáticamente.' : 'Ingresa con tu usuario y contraseña.'}</p>

                <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
                  {isRegistering ? (
                    <>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className="block text-sm font-bold">Nombre<input className="auth-input mt-2" autoComplete="given-name" value={form.firstName} required onChange={(event) => update('firstName', event.target.value)} /></label>
                        <label className="block text-sm font-bold">Apellido<input className="auth-input mt-2" autoComplete="family-name" value={form.lastName} required onChange={(event) => update('lastName', event.target.value)} /></label>
                      </div>
                      <label className="block text-sm font-bold">Usuario generado<input className="auth-input mt-2 bg-cs-sunken" type="text" autoComplete="username" value={generatedUsername} readOnly aria-describedby="generated-username-help" /></label>
                      <p id="generated-username-help" className="-mt-3 text-xs text-cs-muted">Se crea como nombre.apellido, sin espacios ni tildes.</p>
                      {requiresSignupAccessCode && (
                        <label className="block text-sm font-bold">Codigo de acceso<input className="auth-input mt-2" autoComplete="off" value={form.accessCode} required onChange={(event) => update('accessCode', event.target.value)} /></label>
                      )}
                      <label className="flex items-start gap-3 rounded-2xl bg-cs-sunken p-4 text-sm font-bold leading-6">
                        <input type="checkbox" checked={form.acceptedLegal} required onChange={(event) => update('acceptedLegal', event.target.checked)} className="mt-1 size-5 shrink-0 accent-cs-accent" />
                        <span>Acepto los <Link to="/legal" className="text-cs-accent underline">terminos de uso y la politica de privacidad</Link>.</span>
                      </label>
                    </>
                  ) : (
                    <label className="block text-sm font-bold">Usuario<input className="auth-input mt-2" type="text" autoComplete="username" autoCapitalize="none" spellCheck="false" pattern="[a-zA-Z0-9]+(?:\.[a-zA-Z0-9]+)+" title="Usa el formato nombre.apellido, sin espacios ni tildes." placeholder="nombre.apellido" value={form.username} required onChange={(event) => update('username', event.target.value)} /></label>
                  )}
                  <label className="block text-sm font-bold">
                    Contraseña
                    <span className="relative mt-2 block"><input className="auth-input pr-12" type={showPassword ? 'text' : 'password'} minLength="6" autoComplete={isRegistering ? 'new-password' : 'current-password'} value={form.password} required onChange={(event) => update('password', event.target.value)} /><button type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} className="auth-icon-button absolute inset-y-0 right-0 grid w-12 place-items-center rounded-r-2xl text-cs-muted hover:text-cs-ink">{showPassword ? <EyeOff aria-hidden="true" size={19} /> : <Eye aria-hidden="true" size={19} />}</button></span>
                  </label>
                  {!isRegistering && (
                    <div className="-mt-2">
                      <button type="button" aria-expanded={showRecoveryHelp} aria-controls="password-recovery-help" onClick={() => setShowRecoveryHelp((value) => !value)} className="flex min-h-11 items-center text-sm font-bold text-cs-accent hover:underline">¿Olvidaste tu contraseña?</button>
                      {showRecoveryHelp && (
                        <p id="password-recovery-help" className="rounded-2xl bg-cs-sunken p-4 text-sm leading-6 text-cs-muted">
                          Pide a quien te dio acceso a ControlShop un <strong className="font-bold text-cs-ink">enlace para crear una contraseña nueva</strong>. Lo abres en este teléfono o computadora, escribes la nueva y entras. Tus datos no se pierden.
                          <a href={whatsappUrl('Hola, olvidé mi contraseña de ControlShop. ¿Me pueden enviar un enlace para crear una nueva?')} target="_blank" rel="noreferrer" className="mt-3 flex min-h-11 items-center justify-center gap-2 rounded-xl bg-cs-surface font-bold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft"><MessageCircle aria-hidden="true" size={18} />Pedirlo por WhatsApp</a>
                        </p>
                      )}
                    </div>
                  )}

                  {error && <p role="alert" className="flex gap-2 rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger"><CircleAlert aria-hidden="true" className="shrink-0" size={18} />{error}</p>}
                  {message && <p role="status" className="rounded-2xl bg-cs-success-soft p-3 text-sm font-semibold text-cs-success">{message}</p>}

                  <button type="submit" disabled={isLoading || isSubmitting} className="auth-primary flex min-h-[3.25rem] w-full items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white transition hover:bg-cs-accent-hover disabled:cursor-not-allowed disabled:opacity-60">
                    {isSubmitting ? <LoaderCircle aria-hidden="true" className="animate-spin" size={18} /> : isRegistering ? <UserPlus aria-hidden="true" size={18} /> : <LockKeyhole aria-hidden="true" size={18} />}
                    {isRegistering ? 'Crear cuenta' : 'Iniciar sesión'}
                  </button>
                </form>

                {isPublicSignupEnabled ? (
                  <button type="button" className="mt-6 w-full text-sm font-bold text-cs-accent hover:underline" onClick={() => { setIsRegistering((value) => !value); setError(''); setMessage(''); setShowPassword(false) }}>
                    {isRegistering ? 'Ya tengo cuenta' : 'Crear mi primera cuenta'}
                  </button>
                ) : (
                  <p className="mt-6 text-center text-sm leading-6 text-cs-muted lg:text-left">
                    ¿No tienes cuenta? El acceso es por invitación.{' '}
                    <Link to="/legal" className="flex min-h-11 items-center justify-center font-bold text-cs-accent underline underline-offset-2 hover:text-cs-accent-hover lg:inline lg:min-h-0">Términos y privacidad</Link>
                  </p>
                )}
              </>
            )}
          </div>
        </section>

        {/* Solo en computadora: en teléfono y tablet no se muestra. */}
        <aside aria-labelledby="auth-benefits-title" className="relative hidden flex-col justify-center overflow-hidden bg-cs-panel px-14 py-10 text-white lg:flex">
          <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 size-72 rotate-45 rounded-[3rem] bg-white/[0.04]" />
          <div className="relative w-full max-w-md">
            <p className="text-xs font-bold uppercase tracking-[0.06em] text-cs-on-panel-muted">Con ControlShop</p>
            <h2 id="auth-benefits-title" className="mt-2 text-2xl font-extrabold leading-tight tracking-tight">Lleva tu negocio en un solo lugar</h2>
            <ul className="mt-8 divide-y divide-white/10">
              {benefits.map(({ icon: Icon, title, text }) => (
                <li key={title} className="flex items-start gap-4 py-4 first:pt-0 last:pb-0">
                  <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-white/10 text-white ring-1 ring-white/10"><Icon aria-hidden="true" size={20} /></span>
                  <span>
                    <span className="block text-[15px] font-bold leading-6">{title}</span>
                    <span className="mt-0.5 block text-[13px] leading-5 text-cs-on-panel-muted">{text}</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-8 text-[13px] leading-5 text-cs-on-panel-muted">Funciona en el navegador del teléfono y de la computadora.</p>
          </div>
        </aside>
      </div>
    </main>
  )
}

// Solo funciones que la app ya ofrece hoy; nada que todavía no exista.
const benefits = [
  { icon: ReceiptText, title: 'Ventas, abonos y saldos', text: 'Registra cada venta y lo que te debe cada cliente.' },
  { icon: Boxes, title: 'Inventario al día', text: 'Mira qué te queda por categoría y recibe avisos cuando algo se acaba.' },
  { icon: TrendingUp, title: 'Inversión y ganancia', text: 'Conoce cuánto invertiste en cada compra, cuánto has recuperado y tu ganancia estimada.' },
  { icon: Wallet, title: 'Gastos y caja', text: 'Anota tus gastos y compara el efectivo esperado con el que contaste.' },
]

function buildUsername(firstName, lastName) {
  const normalize = (value) => value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const first = normalize(firstName)
  const last = normalize(lastName)
  return first && last ? `${first}.${last}` : ''
}

export default AuthPage

function getAuthErrorMessage(error, isRegistering) {
  const messages = {
    invalid_credentials: 'Usuario o contraseña incorrectos.',
    email_not_confirmed: 'Esta cuenta quedó pendiente de confirmación. Elimínala en Supabase y créala nuevamente.',
    user_already_exists: 'Ese usuario ya existe. Usa la opción “Ya tengo cuenta” para ingresar.',
    signup_disabled: 'La creación de cuentas está desactivada en Supabase.',
    email_provider_disabled: 'El acceso con usuario y contraseña está desactivado en Supabase.',
    invalid_invite_code: 'El codigo de acceso no es valido.',
    terms_required: 'Debes aceptar los terminos y la politica de privacidad.',
    weak_password: 'La contraseña no cumple los requisitos de seguridad.',
    over_request_rate_limit: 'Se hicieron demasiados intentos. Espera un momento y vuelve a probar.',
  }

  if (messages[error?.code]) return messages[error.code]
  if (isRegistering && error?.message?.toLowerCase().includes('already registered')) {
    return 'Ese usuario ya existe. Usa la opción “Ya tengo cuenta” para ingresar.'
  }

  return friendlyErrorMessage(error, 'No fue posible completar el acceso.')
}
