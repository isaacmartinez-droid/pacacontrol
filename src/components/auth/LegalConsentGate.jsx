import { useState } from 'react'
import { CircleAlert, LoaderCircle, LogOut, ShieldCheck } from 'lucide-react'
import LegalDocument from '../legal/LegalDocument'
import { legalHighlights } from '../../legal/legalContent'
import { useAuth } from '../../context/AuthContext'
import { friendlyErrorMessage } from '../../utils/errorMessages'

function LegalConsentGate() {
  const { acceptLegalTerms, signOut } = useAuth()
  const [accepted, setAccepted] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')

  async function handleAccept() {
    if (!accepted) return
    setIsSubmitting(true)
    setError('')

    try {
      await acceptLegalTerms()
    } catch (nextError) {
      setError(friendlyErrorMessage(nextError, 'No fue posible registrar la aceptación.'))
      setIsSubmitting(false)
    }
  }

  return (
    <main className="min-h-dvh bg-cs-canvas px-4 py-5 text-cs-ink sm:px-6 lg:px-8">
      <div className="mx-auto max-w-3xl space-y-4">
        <section className="rounded-3xl bg-cs-surface p-5 shadow-cs-card sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <span className="grid size-12 place-items-center rounded-2xl bg-cs-accent-soft text-cs-on-accent-soft"><ShieldCheck aria-hidden="true" size={24} /></span>
            <button type="button" onClick={signOut} className="summary-card inline-flex min-h-11 items-center gap-2 rounded-2xl px-4 text-sm font-bold text-cs-muted ring-1 ring-cs-line hover:bg-cs-sunken">
              <LogOut aria-hidden="true" size={17} />Salir
            </button>
          </div>
          <h1 className="mt-4 text-2xl font-extrabold tracking-tight">Acepta los términos para continuar</h1>
          <p className="mt-2 text-[15px] leading-6 text-cs-muted">Antes de entrar necesitamos registrar que conoces las condiciones de uso, privacidad, etapa gratuita o pagada, soporte y límites de responsabilidad.</p>
          <ul className="mt-4 grid gap-2 sm:grid-cols-2">
            {legalHighlights.map((highlight) => <li key={highlight} className="rounded-2xl bg-cs-sunken p-3 text-sm font-semibold leading-6">{highlight}</li>)}
          </ul>
        </section>

        <div className="max-h-[28rem] overflow-y-auto rounded-3xl bg-cs-sunken p-3 sm:p-4">
          <LegalDocument compact />
        </div>

        <section className="rounded-3xl bg-cs-surface p-5 shadow-cs-card sm:p-6">
          <label className="flex cursor-pointer items-start gap-3 text-[15px] font-semibold leading-6">
            <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} className="mt-0.5 size-5 shrink-0 accent-[#0a7778]" />
            <span>He leído y acepto los términos de uso y la política de privacidad vigentes.</span>
          </label>
          {error && <p role="alert" className="mt-4 flex gap-2 rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger"><CircleAlert aria-hidden="true" className="shrink-0" size={18} />{error}</p>}
          <button type="button" disabled={!accepted || isSubmitting} onClick={handleAccept} className="auth-primary mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto">
            {isSubmitting ? <LoaderCircle aria-hidden="true" className="animate-spin" size={18} /> : <ShieldCheck aria-hidden="true" size={18} />}
            Aceptar y entrar
          </button>
        </section>
      </div>
    </main>
  )
}

export default LegalConsentGate
