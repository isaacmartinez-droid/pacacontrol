import { useEffect, useMemo, useRef, useState } from 'react'
import { Bell, CheckCircle2, ChevronRight, CircleAlert, FileText, LoaderCircle, Save, SlidersHorizontal } from 'lucide-react'
import { Link } from 'react-router-dom'
import DataExportCard from '../components/common/DataExportCard'
import { isDemoMode } from '../lib/demoMode'
import PageHeader from '../components/common/PageHeader'
import { Card, Field } from '../components/sales/SaleFormParts'
import { usePacaData } from '../context/PacaDataContext'
import { useBusinessSetup, useBusinessTemplates } from '../hooks/useBusinessSetup'
import { defaultBusinessVocabulary, normalizeBusinessVocabulary } from '../utils/businessProfile'
import { friendlyErrorMessage } from '../utils/errorMessages'

const vocabularyFields = [
  ['purchaseSingular', 'Una compra o lote'],
  ['purchasePlural', 'Varias compras o lotes'],
  ['inventoryUnitSingular', 'Una unidad de inventario'],
  ['inventoryUnitPlural', 'Varias unidades de inventario'],
]

const settingsLinks = [
  { to: '/preferencias', icon: SlidersHorizontal, title: 'Ventas y precios', description: 'Valores habituales, categorías y precios por nivel.' },
  { to: '/alertas', icon: Bell, title: 'Alertas y avisos', description: 'Límites de las alertas y notificaciones del dispositivo.' },
  { to: '/legal', icon: FileText, title: 'Términos y privacidad', description: 'Documentos vigentes y uso de tus datos.' },

]

function draftFromProfile(profile) {
  return {
    businessName: profile?.businessName ?? '',
    activityDescription: profile?.activityDescription ?? '',
    vocabulary: normalizeBusinessVocabulary(profile?.vocabulary ?? defaultBusinessVocabulary),
  }
}

export default function SettingsPage() {
  const { data, isLoading } = usePacaData()
  const { saveBusinessProfile } = useBusinessSetup()
  const { templates } = useBusinessTemplates()
  const profile = data.businessProfile
  const [draft, setDraft] = useState(() => draftFromProfile(profile))
  const [isSaving, setIsSaving] = useState(false)
  const [message, setMessage] = useState(null)
  const dirty = useRef(false)

  useEffect(() => {
    if (!dirty.current) setDraft(draftFromProfile(profile))
  }, [profile])

  const templateName = useMemo(() => (
    templates.find((template) => template.key === profile?.templateKey && template.version === profile?.templateVersion)?.name
    ?? (profile?.templateKey === 'legacy_bales' ? 'Venta por lotes' : 'Sin plantilla confirmada')
  ), [templates, profile?.templateKey, profile?.templateVersion])

  function change(field, value) {
    dirty.current = true
    setMessage(null)
    setDraft((current) => ({ ...current, [field]: value }))
  }

  function changeVocabulary(field, value) {
    dirty.current = true
    setMessage(null)
    setDraft((current) => ({
      ...current,
      vocabulary: { ...current.vocabulary, [field]: value },
    }))
  }

  async function handleSave(event) {
    event.preventDefault()
    const businessName = draft.businessName.trim()
    const activityDescription = draft.activityDescription.trim()
    const vocabulary = Object.fromEntries(Object.entries(draft.vocabulary).map(([key, value]) => [key, value.trim()]))
    if (!businessName || businessName.length > 120) {
      setMessage({ type: 'error', text: 'Escribe un nombre de negocio de hasta 120 caracteres.' })
      return
    }
    if (activityDescription.length > 500 || Object.values(vocabulary).some((value) => !value || value.length > 40)) {
      setMessage({ type: 'error', text: 'Revisa la descripción y las palabras personalizadas.' })
      return
    }
    setIsSaving(true)
    setMessage(null)
    try {
      const saved = await saveBusinessProfile({ businessName, activityDescription, vocabulary })
      dirty.current = false
      setDraft(draftFromProfile(saved))
      setMessage({ type: 'success', text: 'Información del negocio actualizada.' })
    } catch (error) {
      setMessage({ type: 'error', text: friendlyErrorMessage(error, 'No fue posible guardar los ajustes.') })
    } finally {
      setIsSaving(false)
    }
  }

  const disabled = !profile || isSaving
  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Ajustes" backTo="/mas" />
      <div className="page-content grid items-start gap-4 pb-[calc(5rem+env(safe-area-inset-bottom))] pt-3 md:pb-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(18rem,0.85fr)] lg:gap-6">
        <form onSubmit={handleSave} className="space-y-4">
          {!isLoading && !profile && (
            <p role="alert" className="flex gap-2 rounded-2xl bg-amber-50 p-4 text-sm font-semibold text-amber-900">
              <CircleAlert aria-hidden="true" className="mt-0.5 shrink-0" size={18} />El perfil general todavía no está instalado en esta base de datos.
            </p>
          )}
          <Card title="Tu negocio">
            <div className="space-y-3">
              <Field label="Nombre visible del negocio"><input className="auth-input" maxLength="120" value={draft.businessName} onChange={(event) => change('businessName', event.target.value)} placeholder="Ej. Mi negocio" disabled={disabled} /></Field>
              <Field label="¿Qué vende o cómo trabaja?">
                <textarea className="auth-input min-h-24 resize-y py-3" maxLength="500" value={draft.activityDescription} onChange={(event) => change('activityDescription', event.target.value)} placeholder="Describe brevemente tu actividad" disabled={disabled} />
              </Field>
              <p className="-mt-1 text-right text-xs text-cs-muted">{draft.activityDescription.length}/500</p>
            </div>
          </Card>
          <Card title="Palabras de tu negocio">
            <p className="-mt-1 mb-3 text-[13px] leading-5 text-cs-muted">Se usan en la mayoría de las pantallas. Por ejemplo, “Compra” y “Piezas”, o “Lote” y “Pares”. Cambiarlas no modifica tus registros.</p>
            <div className="grid grid-cols-2 gap-3">
              {vocabularyFields.map(([field, label]) => (
                <Field key={field} label={label}><input className="auth-input" maxLength="40" value={draft.vocabulary[field]} onChange={(event) => changeVocabulary(field, event.target.value)} disabled={disabled} /></Field>
              ))}
            </div>
          </Card>
          {message && <p role={message.type === 'error' ? 'alert' : 'status'} className={`flex gap-2 rounded-2xl p-3 text-sm font-semibold ${message.type === 'error' ? 'bg-cs-danger-soft text-cs-danger' : 'bg-cs-success-soft text-cs-success'}`}>{message.type === 'success' && <CheckCircle2 aria-hidden="true" className="shrink-0" size={18} />}{message.text}</p>}
          <button type="submit" disabled={disabled || !dirty.current} className="auth-primary inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto">
            {isSaving ? <LoaderCircle aria-hidden="true" className="animate-spin" size={18} /> : <Save aria-hidden="true" size={18} />}
            {isSaving ? 'Guardando…' : 'Guardar ajustes'}
          </button>
        </form>

        <div className="space-y-4">
          <section className="rounded-3xl bg-cs-panel p-5 text-white">
            <p className="text-xs font-bold uppercase tracking-[0.06em] text-cs-on-panel-muted">Forma de trabajar</p>
            <h2 className="mt-1 text-[17px] font-bold">{templateName}</h2>
            <p className="mt-1 text-[13px] leading-5 text-cs-on-panel-muted">{profile?.onboardingStatus === 'completed' ? 'Configuración completa.' : `Configuración pendiente, paso ${profile?.onboardingStep ?? 0} de 7.`}</p>
            <dl className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-2xl bg-white/10 text-[13px]">
              <div className="bg-cs-panel/60 p-3"><dt className="text-cs-on-panel-muted">Inventario</dt><dd className="mt-0.5 font-bold">{profile?.inventoryMode === 'units' ? 'Unidades' : profile?.inventoryMode === 'both' ? 'Unidades y lotes' : 'Lotes'}</dd></div>
              <div className="bg-cs-panel/60 p-3"><dt className="text-cs-on-panel-muted">Variantes</dt><dd className="mt-0.5 font-bold">{profile?.tracksVariants ? 'Activadas' : 'Sin activar'}</dd></div>
            </dl>
          </section>

          <nav aria-label="Secciones de ajustes">
            <ul className="divide-y divide-cs-line overflow-hidden rounded-3xl bg-cs-surface shadow-cs-card">
              {settingsLinks.map(({ to, icon: Icon, title, description }) => (
                <li key={to}>
                  <Link to={to} className="summary-card flex min-h-[4.25rem] items-center gap-3 px-4 py-3 hover:bg-[#fbfcfd]">
                    <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-cs-accent-soft text-cs-on-accent-soft"><Icon aria-hidden="true" size={20} /></span>
                    <span className="min-w-0 flex-1"><span className="block text-[15px] font-bold leading-6">{title}</span><span className="block text-[13px] leading-5 text-cs-muted">{description}</span></span>
                    <ChevronRight aria-hidden="true" className="shrink-0 text-cs-line-strong" size={18} />
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          {!isDemoMode && <DataExportCard />}
        </div>
      </div>
    </div>
  )
}
