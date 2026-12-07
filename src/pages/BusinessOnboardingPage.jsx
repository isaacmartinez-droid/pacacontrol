import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, Boxes, Check, CheckCircle2, CircleAlert, Clock3,
  Layers3, LoaderCircle, LogOut, PackageCheck, Plus, Save, ShoppingBag,
  Sparkles, Store, Tags, Truck, WalletCards, X,
} from 'lucide-react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { BrandSymbol } from '../components/common/BrandLogo'
import { usePacaData } from '../context/PacaDataContext'
import { useBusinessSetup, useBusinessTemplates } from '../hooks/useBusinessSetup'
import {
  BUSINESS_ONBOARDING_LAST_STEP,
  businessOnboardingSubmission,
  createBusinessOnboardingDraft,
  normalizeOnboardingCategories,
  selectBusinessTemplate,
  validateBusinessOnboardingStep,
} from '../utils/businessOnboarding'
import { friendlyErrorMessage } from '../utils/errorMessages'

const steps = [
  { title: 'Tu negocio', short: 'Negocio' },
  { title: 'Tipo de negocio', short: 'Tipo' },
  { title: 'Compras e inventario', short: 'Inventario' },
  { title: 'Forma de venta', short: 'Ventas' },
  { title: 'Entrega de pedidos', short: 'Entrega' },
  { title: 'Categorías reales', short: 'Categorías' },
  { title: 'Confirmar configuración', short: 'Confirmar' },
]

const inventoryChoices = [
  { value: 'units', icon: ShoppingBag, title: 'Por unidades', text: 'Compras y controlas productos individuales.' },
  { value: 'batches', icon: Layers3, title: 'Por lotes', text: 'Compras cajas, fardos, paquetes o lotes completos.' },
  { value: 'both', icon: Boxes, title: 'Ambas formas', text: 'Trabajas con lotes y también con unidades.' },
]

const salesChoices = [
  { value: 'immediate', icon: WalletCards, title: 'Pago inmediato', text: 'La mayoría de ventas se paga al momento.' },
  { value: 'credit', icon: Clock3, title: 'Con saldo pendiente', text: 'Vendes por encargo, apartado o crédito.' },
  { value: 'both', icon: PackageCheck, title: 'Ambas formas', text: 'Recibes pagos completos y también abonos.' },
]

const fulfillmentLabels = { pickup: 'Retiro o entrega directa', delivery: 'Envío o delivery' }
const stepIcons = [Store, Sparkles, Boxes, WalletCards, Truck, Tags, CheckCircle2]

function ChoiceCard({ checked, icon: Icon, title, text, onClick }) {
  return (
    <button
      type="button"
      aria-pressed={checked}
      onClick={onClick}
      className={`onboarding-choice relative flex w-full items-start gap-4 rounded-3xl p-4 text-left transition sm:p-5 ${checked ? 'bg-cs-accent-soft ring-2 ring-cs-accent' : 'bg-cs-surface ring-1 ring-cs-line hover:ring-cs-line-strong'}`}
    >
      <span className={`grid size-11 shrink-0 place-items-center rounded-2xl ${checked ? 'bg-cs-accent text-white' : 'bg-cs-sunken text-cs-muted'}`}><Icon aria-hidden="true" size={21} /></span>
      <span className="min-w-0 flex-1 pr-7">
        <span className={`block text-[15px] font-extrabold leading-6 ${checked ? 'text-cs-on-accent-soft' : 'text-cs-ink'}`}>{title}</span>
        <span className="mt-0.5 block text-[13px] leading-5 text-cs-muted">{text}</span>
      </span>
      <span aria-hidden="true" className={`absolute right-4 top-4 grid size-6 place-items-center rounded-full ${checked ? 'bg-cs-accent text-white' : 'ring-1 ring-cs-line-strong'}`}>{checked && <Check size={14} strokeWidth={3} />}</span>
    </button>
  )
}

function LoadingScreen({ text = 'Cargando la configuración…' }) {
  return <div className="grid min-h-dvh place-items-center bg-cs-canvas px-5 text-center"><div><LoaderCircle aria-hidden="true" className="mx-auto animate-spin text-cs-accent" size={34} /><p role="status" className="mt-4 text-[15px] font-bold text-cs-ink">{text}</p></div></div>
}

export default function BusinessOnboardingPage() {
  const navigate = useNavigate()
  const { signOut } = useAuth()
  const {
    data,
    error: dataError,
    isLoading,
    refresh,
  } = usePacaData()
  const { completeBusinessOnboarding, saveBusinessOnboardingDraft } = useBusinessSetup()
  const { templates: allTemplates, isLoading: isLoadingTemplates, error: templatesError } = useBusinessTemplates()
  const loadError = dataError || templatesError
  const profile = data.businessProfile
  const templates = useMemo(
    () => allTemplates.filter((template) => template.key !== 'legacy_bales'),
    [allTemplates],
  )
  const [draft, setDraft] = useState(null)
  const [step, setStep] = useState(0)
  const [categoryName, setCategoryName] = useState('')
  const [message, setMessage] = useState('')
  const [saveState, setSaveState] = useState('saved')
  const [isChangingStep, setIsChangingStep] = useState(false)
  const [phase, setPhase] = useState('editing')
  const initializedOwner = useRef(null)
  const autosaveTimer = useRef(null)
  const saveQueue = useRef(Promise.resolve())
  // Solo se autoguarda después de un cambio hecho por la persona: abrir la
  // página no guarda un borrador vacío.
  const hasUnsavedChange = useRef(false)

  useEffect(() => {
    if (!profile || initializedOwner.current === profile.ownerId) return
    initializedOwner.current = profile.ownerId
    setDraft(createBusinessOnboardingDraft(profile))
    setStep(Math.min(BUSINESS_ONBOARDING_LAST_STEP, Math.max(0, profile.onboardingStep)))
  }, [profile])

  const templateKeys = useMemo(() => templates.map((template) => template.key), [templates])
  const selectedTemplate = useMemo(
    () => templates.find((template) => template.key === draft?.templateKey) ?? null,
    [draft?.templateKey, templates],
  )

  const queueDraftSave = useCallback((targetStep, targetDraft) => {
    const next = saveQueue.current
      .catch(() => undefined)
      .then(() => saveBusinessOnboardingDraft(targetStep, targetDraft))
    saveQueue.current = next
    return next
  }, [saveBusinessOnboardingDraft])

  // El efecto solo programa el guardado. El estado «Cambio pendiente» se marca
  // en el manejador del evento, no aquí: actualizar estado en un efecto con
  // cada tecla provoca renders en cascada bajo escritura muy rápida.
  useEffect(() => {
    if (!draft || phase !== 'editing' || profile?.onboardingStatus === 'completed' || !hasUnsavedChange.current) return undefined
    window.clearTimeout(autosaveTimer.current)
    autosaveTimer.current = window.setTimeout(async () => {
      hasUnsavedChange.current = false
      setSaveState('saving')
      try {
        await queueDraftSave(step, draft)
        setSaveState('saved')
      } catch {
        setSaveState('error')
      }
    }, 900)
    return () => window.clearTimeout(autosaveTimer.current)
  }, [draft, phase, profile?.onboardingStatus, queueDraftSave, step])

  if ((isLoading && !profile) || isLoadingTemplates) return <LoadingScreen />
  if (profile?.onboardingStatus === 'completed' && phase !== 'preparing') return <Navigate to="/ajustes" replace />
  if (loadError || (!isLoading && !profile)) {
    return (
      <div className="grid min-h-dvh place-items-center bg-cs-canvas px-4">
        <div role="alert" className="w-full max-w-md rounded-3xl bg-cs-surface p-6 text-center shadow-cs-card">
          <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-cs-danger-soft text-cs-danger"><CircleAlert aria-hidden="true" size={26} /></span>
          <h1 className="mt-4 text-xl font-extrabold text-cs-ink">No pudimos iniciar la configuración</h1>
          <p className="mt-2 text-[15px] leading-6 text-cs-muted">{loadError || 'No encontramos el perfil de tu negocio.'}</p>
          <button type="button" onClick={() => refresh()} className="auth-primary mt-6 min-h-12 w-full rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover">Reintentar</button>
        </div>
      </div>
    )
  }
  if (!draft) return <LoadingScreen />

  if (phase === 'preparing') {
    return (
      <div className="auth-backdrop auth-backdrop-always grid min-h-dvh px-6 text-center text-white">
        <div className="m-auto max-w-md">
          <BrandSymbol tone="white" className="mx-auto size-16" />
          <h1 className="mt-7 text-[1.75rem] font-extrabold leading-tight sm:text-4xl">Estamos adaptando tu sistema</h1>
          <p className="mt-3 text-[15px] leading-6 text-cs-on-panel-muted">Guardamos tus categorías, palabras y forma de trabajar. Espera un momento mientras preparamos tu espacio.</p>
          <div className="mx-auto mt-8 h-1.5 w-48 overflow-hidden rounded-full bg-white/10"><span className="onboarding-progress block h-full w-1/2 rounded-full bg-cs-accent" /></div>
        </div>
      </div>
    )
  }

  function markChanged() {
    hasUnsavedChange.current = true
    setSaveState('pending')
  }

  function updateDraft(values) {
    setMessage('')
    markChanged()
    setDraft((current) => ({ ...current, ...values }))
  }

  function chooseTemplate(template) {
    const previous = templates.find((item) => item.key === draft.templateKey) ?? null
    setMessage('')
    markChanged()
    setDraft((current) => selectBusinessTemplate(current, template, previous))
  }

  function toggleFulfillment(value) {
    const exists = draft.fulfillmentMethods.includes(value)
    const next = exists ? draft.fulfillmentMethods.filter((item) => item !== value) : [...draft.fulfillmentMethods, value]
    if (next.length) updateDraft({ fulfillmentMethods: next })
  }

  const suggestions = (selectedTemplate?.suggestedCategories ?? []).filter((category) => !draft.categories.some((item) => item.toLocaleLowerCase('es') === category.toLocaleLowerCase('es')))

  function addCategory() {
    const next = normalizeOnboardingCategories([...draft.categories, categoryName])
    if (!categoryName.trim()) return
    if (next.length === draft.categories.length) {
      setMessage('Esa categoría ya está en la lista o no es válida.')
      return
    }
    updateDraft({ categories: next })
    setCategoryName('')
  }

  async function moveTo(targetStep) {
    const validation = targetStep > step ? validateBusinessOnboardingStep(step, draft, templateKeys) : ''
    if (validation) {
      setMessage(validation)
      return
    }
    window.clearTimeout(autosaveTimer.current)
    hasUnsavedChange.current = false
    setIsChangingStep(true)
    setMessage('')
    setSaveState('saving')
    try {
      await queueDraftSave(targetStep, draft)
      setStep(targetStep)
      setSaveState('saved')
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (saveError) {
      setSaveState('error')
      setMessage(friendlyErrorMessage(saveError, 'No pudimos guardar el avance.'))
    } finally {
      setIsChangingStep(false)
    }
  }

  async function finish() {
    const validation = validateBusinessOnboardingStep(BUSINESS_ONBOARDING_LAST_STEP, draft, templateKeys)
    if (validation) {
      setMessage(validation)
      return
    }
    window.clearTimeout(autosaveTimer.current)
    hasUnsavedChange.current = false
    setMessage('')
    setPhase('preparing')
    try {
      await saveQueue.current.catch(() => undefined)
      await Promise.all([
        completeBusinessOnboarding(draft),
        new Promise((resolve) => window.setTimeout(resolve, 900)),
      ])
      navigate('/recorrido-inicial', { replace: true })
    } catch (finishError) {
      setPhase('editing')
      setMessage(friendlyErrorMessage(finishError, 'No pudimos completar la configuración.'))
    }
  }

  const submission = businessOnboardingSubmission(draft)
  const StepIcon = stepIcons[step]
  const progress = `${((step + 1) / steps.length) * 100}%`
  const saveLabel = saveState === 'saving' ? 'Guardando…' : saveState === 'pending' ? 'Cambio pendiente' : saveState === 'error' ? 'Sin guardar' : 'Avance guardado'
  const summaryRows = [
    ['Negocio', submission.businessName],
    ['Tipo', selectedTemplate?.name ?? 'Sin seleccionar'],
    ['Inventario', inventoryChoices.find((item) => item.value === submission.inventoryMode)?.title ?? 'Sin seleccionar'],
    ['Ventas', salesChoices.find((item) => item.value === submission.salesMode)?.title ?? 'Sin seleccionar'],
    ['Entrega', submission.fulfillmentMethods.map((method) => fulfillmentLabels[method]).filter(Boolean).join(' y ') || 'Sin seleccionar'],
    ['Tallas, colores u otras variantes', submission.tracksVariants ? 'Sí, las diferencio' : 'No por ahora'],
    ['Qué vendes o cómo trabajas', submission.activityDescription || 'Sin descripción'],
  ]

  return (
    <div className="min-h-dvh bg-cs-canvas text-cs-ink">
      <header className="sticky top-0 z-30 border-b border-cs-line bg-cs-surface/95 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <BrandSymbol className="size-9 shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-bold leading-4 text-cs-muted">Paso {step + 1} de {steps.length}</p>
              <p className="truncate text-[15px] font-extrabold leading-5">Configura tu negocio</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <span role="status" title={saveLabel} className={`flex min-h-11 items-center gap-1.5 px-2 text-xs font-bold ${saveState === 'error' ? 'text-cs-danger' : 'text-cs-muted'}`}>
              {saveState === 'saving' || saveState === 'pending' ? <LoaderCircle aria-hidden="true" className="animate-spin" size={16} /> : saveState === 'error' ? <CircleAlert aria-hidden="true" size={16} /> : <Save aria-hidden="true" size={16} />}
              <span className="sr-only sm:not-sr-only">{saveLabel}</span>
            </span>
            <button type="button" onClick={() => signOut()} className="onboarding-ghost inline-flex min-h-11 items-center gap-2 rounded-2xl px-3 text-[13px] font-bold text-cs-muted hover:bg-cs-sunken hover:text-cs-ink"><LogOut aria-hidden="true" size={17} />Salir</button>
          </div>
        </div>
        <div className="h-1 bg-cs-sunken" role="progressbar" aria-label="Avance de la configuración" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={step + 1}>
          <div className="h-full rounded-r-full bg-cs-accent transition-[width] duration-300" style={{ width: progress }} />
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl px-4 pb-[calc(7rem+env(safe-area-inset-bottom))] pt-6 sm:px-6 lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-8 lg:pb-12 lg:pt-10">
        <aside className="hidden lg:block">
          <ol className="sticky top-28 space-y-1">
            {steps.map((item, index) => (
              <li key={item.short} aria-current={index === step ? 'step' : undefined} className={`flex min-h-11 items-center gap-3 rounded-2xl px-3 text-sm font-bold ${index === step ? 'bg-cs-surface text-cs-ink shadow-cs-card' : index < step ? 'text-cs-on-accent-soft' : 'text-cs-muted'}`}>
                <span className={`grid size-7 shrink-0 place-items-center rounded-full text-xs ${index < step ? 'bg-cs-accent text-white' : index === step ? 'bg-cs-ink text-white' : 'bg-cs-sunken text-cs-muted'}`}>{index < step ? <Check aria-hidden="true" size={14} strokeWidth={3} /> : index + 1}</span>
                {item.short}
              </li>
            ))}
          </ol>
        </aside>

        <section className="mx-auto min-w-0 max-w-2xl lg:mx-0 lg:max-w-none lg:rounded-[2rem] lg:bg-cs-surface lg:p-10 lg:shadow-cs-card">
          <span className="grid size-12 place-items-center rounded-2xl bg-cs-accent-soft text-cs-on-accent-soft"><StepIcon aria-hidden="true" size={23} /></span>

          {step === 0 && <div>
            <h1 className="mt-4 text-[1.625rem] font-extrabold leading-tight tracking-tight sm:text-3xl">Cuéntanos sobre tu negocio</h1>
            <p className="mt-2 text-[15px] leading-6 text-cs-muted">Usaremos esta información para mostrar palabras y opciones apropiadas. No cambiaremos operaciones ni inventaremos productos.</p>
            <div className="mt-7 grid gap-5">
              <label className="block text-sm font-bold">Nombre del negocio
                <input autoFocus className="auth-input mt-2" maxLength="120" value={draft.businessName} onChange={(event) => updateDraft({ businessName: event.target.value })} placeholder="Ej. Variedades Luna" />
              </label>
              <label className="block text-sm font-bold">¿Qué vendes o cómo trabajas? <span className="font-medium text-cs-muted">(opcional)</span>
                <textarea className="auth-input mt-2 min-h-28 resize-y" maxLength="500" value={draft.activityDescription} onChange={(event) => updateDraft({ activityDescription: event.target.value })} placeholder="Ej. Vendo calzado y accesorios por redes sociales y en un local." />
                <span className="mt-1 block text-right text-xs font-semibold text-cs-muted">{draft.activityDescription.length}/500</span>
              </label>
            </div>
          </div>}

          {step === 1 && <div>
            <h1 className="mt-4 text-[1.625rem] font-extrabold leading-tight tracking-tight sm:text-3xl">¿Qué tipo de negocio tienes?</h1>
            <p className="mt-2 text-[15px] leading-6 text-cs-muted">Elige la opción más cercana. Solo sirve como punto de partida y podrás editar todas las categorías.</p>
            <div className="mt-6 grid gap-3 md:grid-cols-2">{templates.map((template) => <ChoiceCard key={`${template.key}-${template.version}`} checked={draft.templateKey === template.key} icon={template.key === 'manual' ? Tags : Store} title={template.name} text={template.description} onClick={() => chooseTemplate(template)} />)}</div>
          </div>}

          {step === 2 && <div>
            <h1 className="mt-4 text-[1.625rem] font-extrabold leading-tight tracking-tight sm:text-3xl">¿Cómo compras y controlas inventario?</h1>
            <p className="mt-2 text-[15px] leading-6 text-cs-muted">Esto adapta la forma de hablar de compras, lotes y productos.</p>
            <div className="mt-6 grid gap-3">{inventoryChoices.map((choice) => <ChoiceCard key={choice.value} checked={draft.inventoryMode === choice.value} {...choice} onClick={() => updateDraft({ inventoryMode: choice.value })} />)}</div>
            <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-3xl bg-cs-surface p-4 ring-1 ring-cs-line"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-cs-accent" checked={draft.tracksVariants} onChange={(event) => updateDraft({ tracksVariants: event.target.checked })} /><span><span className="block text-[15px] font-bold leading-6">Necesito diferenciar tallas, colores u otras variantes</span><span className="mt-0.5 block text-[13px] leading-5 text-cs-muted">Podrás registrar tus productos con sus variantes en Productos y comprar y vender cada una por separado.</span></span></label>
          </div>}

          {step === 3 && <div>
            <h1 className="mt-4 text-[1.625rem] font-extrabold leading-tight tracking-tight sm:text-3xl">¿Cómo suelen pagarte?</h1>
            <p className="mt-2 text-[15px] leading-6 text-cs-muted">El sistema conservará pagos, abonos y saldos según tu forma de venta.</p>
            <div className="mt-6 grid gap-3">{salesChoices.map((choice) => <ChoiceCard key={choice.value} checked={draft.salesMode === choice.value} {...choice} onClick={() => updateDraft({ salesMode: choice.value })} />)}</div>
          </div>}

          {step === 4 && <div>
            <h1 className="mt-4 text-[1.625rem] font-extrabold leading-tight tracking-tight sm:text-3xl">¿Cómo entregas los pedidos?</h1>
            <p className="mt-2 text-[15px] leading-6 text-cs-muted">Puedes elegir una o ambas opciones.</p>
            <div className="mt-6 grid gap-3">
              <ChoiceCard checked={draft.fulfillmentMethods.includes('pickup')} icon={Store} title="Retiro o entrega directa" text="El cliente recoge o recibe el producto directamente en tu negocio." onClick={() => toggleFulfillment('pickup')} />
              <ChoiceCard checked={draft.fulfillmentMethods.includes('delivery')} icon={Truck} title="Envío o delivery" text="Das seguimiento al costo, cobro y estado del envío." onClick={() => toggleFulfillment('delivery')} />
            </div>
          </div>}

          {step === 5 && <div>
            <h1 className="mt-4 text-[1.625rem] font-extrabold leading-tight tracking-tight sm:text-3xl">Confirma tus categorías reales</h1>
            <p className="mt-2 text-[15px] leading-6 text-cs-muted">Agrega solo las categorías que de verdad usarás. Nada se crea hasta que confirmes el último paso.</p>
            <div className="mt-6 flex gap-2">
              <label className="sr-only" htmlFor="new-business-category">Nueva categoría</label>
              <input id="new-business-category" className="auth-input min-w-0" maxLength="80" value={categoryName} onChange={(event) => setCategoryName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addCategory() } }} placeholder="Ej. Zapatos" />
              <button type="button" onClick={addCategory} className="onboarding-ghost inline-flex min-h-[3.25rem] shrink-0 items-center gap-1.5 rounded-2xl bg-cs-accent-soft px-4 text-[15px] font-extrabold text-cs-on-accent-soft hover:bg-[#c8ebe9]"><Plus aria-hidden="true" size={18} />Agregar</button>
            </div>
            <div className="mt-4 flex min-h-24 flex-wrap content-start gap-2 rounded-3xl bg-cs-surface p-4 ring-1 ring-cs-line">
              {draft.categories.length ? draft.categories.map((category) => <span key={category.toLocaleLowerCase('es')} className="inline-flex min-h-10 items-center gap-1 rounded-full bg-cs-sunken pl-4 pr-1 text-sm font-bold">{category}<button type="button" aria-label={`Eliminar ${category}`} onClick={() => updateDraft({ categories: draft.categories.filter((item) => item !== category) })} className="onboarding-ghost grid size-9 place-items-center rounded-full text-cs-muted hover:bg-cs-danger-soft hover:text-cs-danger"><X aria-hidden="true" size={16} /></button></span>) : <p className="m-auto text-sm font-semibold text-cs-muted">Todavía no agregaste categorías.</p>}
            </div>
            <p className="mt-2 text-right text-xs font-bold text-cs-muted">{draft.categories.length}/30 categorías</p>
            {suggestions.length > 0 && <div className="mt-4">
              <p className="text-sm font-bold text-cs-muted">Sugerencias: toca para agregar</p>
              <div className="mt-2 flex flex-wrap gap-2">{suggestions.map((category) => <button key={category} type="button" onClick={() => updateDraft({ categories: normalizeOnboardingCategories([...draft.categories, category]) })} className="onboarding-ghost inline-flex min-h-10 items-center gap-1 rounded-full px-3.5 text-sm font-bold text-cs-on-accent-soft border border-dashed border-cs-line hover:bg-cs-accent-soft"><Plus aria-hidden="true" size={15} />{category}</button>)}</div>
            </div>}
          </div>}

          {step === 6 && <div>
            <h1 className="mt-4 text-[1.625rem] font-extrabold leading-tight tracking-tight sm:text-3xl">Revisa antes de preparar tu espacio</h1>
            <p className="mt-2 text-[15px] leading-6 text-cs-muted">Al confirmar se crearán únicamente las categorías de esta lista. Después podrás cambiarlas desde Ajustes y Preferencias.</p>
            <dl className="mt-6 divide-y divide-cs-line rounded-3xl bg-cs-surface px-4 ring-1 ring-cs-line">
              {summaryRows.map(([label, value]) => (
                <div key={label} className="py-3.5">
                  <dt className="text-[13px] font-semibold text-cs-muted">{label}</dt>
                  <dd className="mt-0.5 break-words text-[15px] font-bold">{value}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-4 rounded-3xl bg-cs-accent-soft p-4">
              <p className="text-[13px] font-semibold text-cs-on-accent-soft">Categorías que se crearán</p>
              <p className="mt-1 text-[15px] font-bold leading-6 text-cs-on-accent-soft">{submission.categories.join(' · ') || 'Ninguna'}</p>
            </div>
          </div>}

          {message && <p role="alert" className="mt-6 flex items-start gap-2 rounded-2xl bg-cs-danger-soft p-4 text-sm font-semibold text-cs-danger"><CircleAlert aria-hidden="true" className="mt-0.5 shrink-0" size={18} />{message}</p>}

          {/* Teléfono y tablet: acciones fijas abajo, al alcance del pulgar. Computadora: al final de la tarjeta. */}
          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-cs-line bg-cs-surface/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur sm:px-6 lg:static lg:mt-10 lg:border-t lg:bg-transparent lg:px-0 lg:pb-0 lg:pt-6 lg:backdrop-blur-none">
            <div className="mx-auto flex max-w-2xl items-center gap-3 lg:max-w-none">
              <button type="button" disabled={step === 0 || isChangingStep} onClick={() => moveTo(step - 1)} className="onboarding-ghost inline-flex min-h-[3.25rem] items-center justify-center gap-2 rounded-2xl px-4 text-[15px] font-bold text-cs-muted hover:bg-cs-sunken hover:text-cs-ink disabled:invisible"><ArrowLeft aria-hidden="true" size={18} />Anterior</button>
              {step < BUSINESS_ONBOARDING_LAST_STEP
                ? <button type="button" disabled={isChangingStep} onClick={() => moveTo(step + 1)} className="auth-primary ml-auto inline-flex min-h-[3.25rem] flex-1 items-center justify-center gap-2 rounded-2xl bg-cs-accent px-6 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-60 sm:flex-none">{isChangingStep ? <LoaderCircle aria-hidden="true" className="animate-spin" size={18} /> : null}{isChangingStep ? 'Guardando…' : 'Continuar'}{!isChangingStep && <ArrowRight aria-hidden="true" size={18} />}</button>
                : <button type="button" onClick={finish} className="auth-primary ml-auto inline-flex min-h-[3.25rem] flex-1 items-center justify-center gap-2 rounded-2xl bg-cs-accent px-6 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover sm:flex-none"><Sparkles aria-hidden="true" size={18} />Preparar mi sistema</button>}
            </div>
          </div>
        </section>
      </main>
    </div>
  )
}
