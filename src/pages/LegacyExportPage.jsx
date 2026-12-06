import { CircleAlert, CircleCheck, Download, Eye, EyeOff, LoaderCircle, MessageCircle, Share2 } from 'lucide-react'
import { useState } from 'react'
import { BrandWordmark } from '../components/common/BrandLogo'
import { exportLegacyData } from '../lib/legacyExport'
import { friendlyErrorMessage } from '../utils/errorMessages'
import { whatsappUrl } from '../utils/support'

const SUMMARY = [
  ['bales', 'Compras'],
  ['sales', 'Ventas'],
  ['expenses', 'Gastos'],
  ['customers', 'Clientes'],
]

function LegacyExportPage() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [status, setStatus] = useState('idle')
  const [progress, setProgress] = useState(null)
  const [backup, setBackup] = useState(null)
  const [error, setError] = useState('')

  async function submit(event) {
    event.preventDefault()
    setError('')
    setStatus('working')
    try {
      const data = await exportLegacyData({ username, password }, setProgress)
      setPassword('')
      setBackup(data)
      setStatus('done')
    } catch (nextError) {
      const invalid = /invalid login|invalid_credentials/i.test(nextError?.message ?? '')
      setError(invalid ? 'Usuario o contraseña incorrectos. Usa los mismos con los que entrabas antes.' : friendlyErrorMessage(nextError, 'No pudimos copiar tus datos. Intenta de nuevo.'))
      setStatus('idle')
    }
  }

  const fileName = backup ? `controlshop-respaldo-${username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '') || 'datos'}.json` : ''
  const file = backup ? new File([JSON.stringify(backup)], fileName, { type: 'application/json' }) : null
  const canShare = Boolean(file && navigator.canShare?.({ files: [file] }))

  function download() {
    const url = URL.createObjectURL(file)
    const anchor = Object.assign(document.createElement('a'), { href: url, download: fileName })
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  async function share() {
    try { await navigator.share({ files: [file], title: 'Respaldo ControlShop' }) } catch { /* cancelado */ }
  }

  return (
    <main className="auth-backdrop auth-backdrop-always flex min-h-dvh flex-col items-center justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] text-cs-ink">
      <div className="mb-5 flex flex-col items-center">
        <BrandWordmark surface="dark" className="h-[4.5rem] w-auto max-w-[19rem]" />
      </div>

      <section className="w-full max-w-md rounded-[1.75rem] bg-cs-surface px-6 py-7 shadow-[0_24px_60px_rgba(0,8,24,0.45)] sm:px-10 sm:py-10">
        <h1 className="text-center text-[1.75rem] font-extrabold leading-tight tracking-tight">{status === 'done' ? 'Tus datos están listos' : 'Trae tus datos de la versión anterior'}</h1>

        {status !== 'done' && (
          <form onSubmit={submit} className="mt-4 space-y-5">
            <p className="text-center text-[15px] leading-6 text-cs-muted">Entra con el usuario y la contraseña que usabas antes. Copiamos tus compras, ventas, gastos y clientes para pasarlos a tu cuenta nueva. Tu contraseña no se guarda.</p>
            <label className="block text-sm font-bold">Usuario anterior
              <input className="auth-input mt-2" autoComplete="username" autoCapitalize="none" spellCheck="false" placeholder="nombre.apellido" value={username} required onChange={(event) => { setUsername(event.target.value); setError('') }} />
            </label>
            <label className="block text-sm font-bold">Contraseña anterior
              <span className="relative mt-2 block"><input className="auth-input pr-12" type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} required onChange={(event) => { setPassword(event.target.value); setError('') }} /><button type="button" onClick={() => setShowPassword((value) => !value)} className="auth-icon-button absolute inset-y-0 right-0 grid w-12 place-items-center rounded-r-2xl text-cs-muted hover:text-cs-ink" aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}>{showPassword ? <EyeOff aria-hidden="true" size={19} /> : <Eye aria-hidden="true" size={19} />}</button></span>
            </label>
            {error && <p role="alert" className="flex gap-2 rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger"><CircleAlert aria-hidden="true" className="shrink-0" size={18} />{error}</p>}
            <button disabled={status === 'working'} className="auth-primary flex min-h-[3.25rem] w-full items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-60">
              {status === 'working' ? <LoaderCircle aria-hidden="true" className="animate-spin" size={19} /> : <Download aria-hidden="true" size={19} />}
              {status === 'working' ? `Copiando… ${progress ? `${progress.index + 1} de ${progress.total}` : ''}` : 'Copiar mis datos'}
            </button>
          </form>
        )}

        {status === 'done' && (
          <div className="mt-4 space-y-5">
            <p className="flex items-center justify-center gap-2 text-center text-[15px] font-semibold text-cs-muted"><CircleCheck aria-hidden="true" className="text-emerald-600" size={20} />Copiamos esto de tu negocio:</p>
            <dl className="grid grid-cols-2 gap-3">
              {SUMMARY.map(([table, label]) => (
                <div key={table} className="rounded-2xl bg-cs-sunken p-4 text-center">
                  <dt className="text-xs font-bold text-cs-muted">{label}</dt>
                  <dd className="mt-1 text-2xl font-extrabold tabular-nums">{backup.tables[table]?.length ?? 0}</dd>
                </div>
              ))}
            </dl>
            <p className="text-center text-[15px] leading-6 text-cs-muted">Ahora envíanos el archivo por WhatsApp para pasarlo a tu cuenta nueva.</p>
            {canShare && <button type="button" onClick={share} className="auth-primary flex min-h-[3.25rem] w-full items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover"><Share2 aria-hidden="true" size={19} />Enviar archivo</button>}
            <button type="button" onClick={download} className="flex min-h-[3.25rem] w-full items-center justify-center gap-2 rounded-2xl font-extrabold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft"><Download aria-hidden="true" size={19} />Descargar archivo</button>
            <a href={whatsappUrl('Hola, ya copié mis datos de la versión anterior de ControlShop. Te envío el archivo.')} target="_blank" rel="noreferrer" className="flex min-h-[3.25rem] w-full items-center justify-center gap-2 rounded-2xl font-extrabold text-emerald-700 ring-1 ring-cs-line hover:bg-emerald-50"><MessageCircle aria-hidden="true" size={19} />Abrir WhatsApp</a>
          </div>
        )}
      </section>
    </main>
  )
}

export default LegacyExportPage
