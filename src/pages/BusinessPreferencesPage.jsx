import { useEffect, useMemo, useRef, useState } from 'react'
import { BadgeDollarSign, Check, CircleAlert, LoaderCircle, Plus, Save, Settings2 } from 'lucide-react'
import PageHeader from '../components/common/PageHeader'
import { Field, MoneyField, Segmented } from '../components/sales/SaleFormParts'
import { usePacaData } from '../context/PacaDataContext'
import { normalizeBusinessSettings } from '../utils/businessSettings'
import { recordedCategories, lastRecordedOperations } from '../utils/recordedPreferences'
import { formatCurrency } from '../utils/currency'
import { getBusinessTerms } from '../utils/businessProfile'

const tabs = (terms) => [
  { id: 'prices', label: 'Precios', icon: BadgeDollarSign },
  // El inicio ya no usa indicadores configurables (se organiza por preguntas fijas).
  { id: 'defaults', label: `Ventas y ${terms.purchasePluralLower}`, icon: Settings2 },
]

const paymentMethods = [
  { id: 'cash', label: 'Efectivo' },
  { id: 'transfer', label: 'Transferencia' },
  { id: 'card', label: 'Tarjeta' },
  { id: 'other', label: 'Otro' },
]

function priceDraft(categories) {
  return categories.map((category) => ({
    categoryId: category.id,
    name: category.name,
    economicPrice: category.prices?.economic || '',
    standardPrice: category.prices?.standard || '',
    premiumPrice: category.prices?.premium || '',
  }))
}

function BusinessPreferencesPage() {
  const { data, isLoading, saveBusinessSettings, saveCategoryPrices, createCategory } = usePacaData()
  const terms = getBusinessTerms(data.businessProfile)
  const [activeTab, setActiveTab] = useState('prices')
  const [settings, setSettings] = useState(() => normalizeBusinessSettings(data.settings))
  const [prices, setPrices] = useState([])
  const [isSaving, setIsSaving] = useState(false)
  const [message, setMessage] = useState(null)
  const [categoryName, setCategoryName] = useState('')
  const [addingCategory, setAddingCategory] = useState(false)
  const dirtySettings = useRef(new Set())
  const dirtyPrices = useRef(new Set())
  const categories = useMemo(() => recordedCategories(data), [data.categories, data.bales, data.baleInventory])
  const last = useMemo(() => lastRecordedOperations(data), [data.sales, data.bales])

  useEffect(() => setSettings((current) => {
    const next = normalizeBusinessSettings(data.settings)
    for (const field of dirtySettings.current) next[field] = current[field]
    return next
  }), [data.settings])
  useEffect(() => setPrices((current) => priceDraft(categories).map((rule) => {
    const previous = current.find((item) => item.categoryId === rule.categoryId)
    if (previous) for (const field of ['economicPrice', 'standardPrice', 'premiumPrice']) {
      if (dirtyPrices.current.has(`${rule.categoryId}:${field}`)) rule[field] = previous[field]
    }
    return rule
  })), [categories])

  async function addCategory(event) {
    event.preventDefault()
    setAddingCategory(true)
    setMessage(null)
    try {
      await createCategory(categoryName)
      setCategoryName('')
      setMessage({ type: 'success', text: 'Categoría agregada. No se creó inventario ni una compra.' })
    } catch (error) { setMessage({ type: 'error', text: error.message }) }
    finally { setAddingCategory(false) }
  }

  function copyDefaults(values) {
    for (const field of Object.keys(values)) dirtySettings.current.add(field)
    setSettings((current) => ({ ...current, ...values }))
    setMessage({ type: 'success', text: 'Valores copiados de tus registros. Pulsa Guardar preferencias para conservarlos.' })
  }

  function updateSetting(field, value) {
    dirtySettings.current.add(field)
    setSettings((current) => ({ ...current, [field]: value }))
    setMessage(null)
  }

  function updatePrice(categoryId, field, value) {
    dirtyPrices.current.add(`${categoryId}:${field}`)
    setPrices((current) => current.map((rule) => rule.categoryId === categoryId ? { ...rule, [field]: value } : rule))
    setMessage(null)
  }

  async function saveCurrentTab() {
    setIsSaving(true)
    setMessage(null)
    try {
      if (activeTab === 'prices') {
        const normalized = prices.map((rule) => ({
          ...rule,
          economicPrice: Number(rule.economicPrice) || 0,
          standardPrice: Number(rule.standardPrice) || 0,
          premiumPrice: Number(rule.premiumPrice) || 0,
        }))
        if (normalized.some((rule) => [rule.economicPrice, rule.standardPrice, rule.premiumPrice].some((price) => price < 0))) {
          throw new Error('Los precios no pueden ser negativos.')
        }
        if (normalized.some((rule) => rule.standardPrice > 0 && rule.economicPrice > rule.standardPrice)) {
          throw new Error('El precio económico no puede superar al precio normal.')
        }
        if (normalized.some((rule) => rule.premiumPrice > 0 && rule.standardPrice > rule.premiumPrice)) {
          throw new Error('El precio normal no puede superar al precio premium.')
        }
        if (normalized.some((rule) => rule.premiumPrice > 0 && rule.economicPrice > rule.premiumPrice)) {
          throw new Error('El precio económico no puede superar al precio premium.')
        }
        await saveCategoryPrices(normalized)
        dirtyPrices.current.clear()
        setPrices(normalized.map((rule) => ({ ...rule, economicPrice: rule.economicPrice || '', standardPrice: rule.standardPrice || '', premiumPrice: rule.premiumPrice || '' })))
      } else {
        await saveBusinessSettings(settings)
        dirtySettings.current.clear()
        setSettings(normalizeBusinessSettings(settings))
      }
      setMessage({ type: 'success', text: 'Preferencias guardadas correctamente.' })
    } catch (error) {
      setMessage({ type: 'error', text: error.message || 'No fue posible guardar las preferencias.' })
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Ventas y precios" backTo="/ajustes" />
      <div className="page-content pb-5 pt-3 md:pb-8">
        <div className="mx-auto max-w-3xl space-y-4">
          <Segmented label="Secciones de preferencias" options={tabs(terms)} value={activeTab} onChange={(id) => { setActiveTab(id); setMessage(null) }} />
          <fieldset disabled={isSaving || addingCategory || isLoading} className="space-y-4">
            {activeTab === 'prices' && (
              <>
                <PricePreferences prices={prices} updatePrice={updatePrice} isLoading={isLoading} lastPrices={last.prices} />
                <form onSubmit={addCategory} className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
                  <Field label="Nombre de la nueva categoría"><input value={categoryName} onChange={(event) => setCategoryName(event.target.value)} maxLength={80} required placeholder="Escribe el nombre que usas" className="auth-input" /></Field>
                  <button type="submit" disabled={addingCategory || isLoading || !categoryName.trim()} className="summary-card mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-2xl bg-cs-accent-soft px-4 text-sm font-bold text-cs-on-accent-soft disabled:opacity-50"><Plus aria-hidden="true" size={16} />{addingCategory ? 'Agregando…' : 'Agregar más'}</button>
                  <p className="mt-2 text-[13px] text-cs-muted">Agrega solo lo que vendes. El nombre se recuerda para tus próximas compras.</p>
                </form>
              </>
            )}
            {activeTab === 'defaults' && <DefaultPreferences settings={settings} updateSetting={updateSetting} last={last} copyDefaults={copyDefaults} terms={terms} />}
          </fieldset>

          {message && <p role="status" className={`flex items-center gap-2 rounded-2xl p-3 text-sm font-semibold ${message.type === 'success' ? 'bg-cs-success-soft text-cs-success' : 'bg-cs-danger-soft text-cs-danger'}`}>{message.type === 'success' ? <Check aria-hidden="true" size={18} /> : <CircleAlert aria-hidden="true" size={18} />}{message.text}</p>}
          <button type="button" disabled={isSaving || addingCategory || isLoading || (activeTab === 'prices' && !prices.length)} onClick={saveCurrentTab} className="auth-primary inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-50 sm:w-auto">{isSaving ? <LoaderCircle aria-hidden="true" className="animate-spin" size={19} /> : <Save aria-hidden="true" size={19} />}{isSaving ? 'Guardando…' : 'Guardar preferencias'}</button>
        </div>
      </div>
    </div>
  )
}

function PricePreferences({ prices, updatePrice, isLoading, lastPrices }) {
  const levels = [['economicPrice', 'Económico'], ['standardPrice', 'Normal'], ['premiumPrice', 'Premium']]
  return (
    <section className="space-y-3">
      <p className="px-1 text-[13px] leading-5 text-cs-muted">Precio por nivel en cada categoría. Si dejas un campo vacío, se calcula con el costo y la ganancia deseada. Nada se llena por suposición.</p>
      {!isLoading && !prices.length && <p className="rounded-3xl bg-cs-surface p-5 text-[15px] text-cs-muted shadow-cs-card">Todavía no hay categorías en tus compras. Agrega una por nombre o registra tu primera compra.</p>}
      {prices.map((rule) => (
        <article key={rule.categoryId} className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
          <h3 className="text-[15px] font-bold">{rule.name}</h3>
          {lastPrices.has(rule.categoryId) && (
            <div className="mt-2 rounded-2xl bg-cs-sunken p-3 text-[13px] text-cs-muted">
              <p>Última venta de esta categoría. Puedes copiar su precio al nivel que quieras.</p>
              {lastPrices.get(rule.categoryId).map((price) => (
                <div key={price} className="mt-2 flex flex-wrap items-center gap-2">
                  <b className="mr-1 text-[15px] tabular-nums text-cs-ink">{formatCurrency(price)}</b>
                  {levels.map(([field, label]) => <button key={field} type="button" aria-label={`Copiar ${formatCurrency(price)} a ${label} de ${rule.name}`} onClick={() => updatePrice(rule.categoryId, field, String(price))} className="summary-card min-h-9 rounded-xl bg-cs-surface px-3 text-xs font-bold text-cs-accent ring-1 ring-cs-line">→ {label}</button>)}
                </div>
              ))}
            </div>
          )}
          <div className="mt-3 grid grid-cols-3 gap-2">{levels.map(([field, label]) => <MoneyField key={field} label={label} value={rule[field]} onChange={(value) => updatePrice(rule.categoryId, field, value)} />)}</div>
        </article>
      ))}
    </section>
  )
}

function DefaultPreferences({ settings, updateSetting, last, copyDefaults, terms }) {
  return (
    <>
      <p className="px-1 text-[13px] leading-5 text-cs-muted">Valores con los que empiezan tus formularios. No son pagos ni ganancias registrados.</p>
      <DefaultsGroup title="Ventas" description="Cada venta nueva empieza con estos valores; igual puedes cambiarlos al registrarla." action={last.sale && <CopyButton onClick={() => copyDefaults({ defaultPaymentMethod: last.sale.method, defaultPaymentStatus: last.sale.status })}>Usar valores de última venta</CopyButton>}>
        <Field label="Método de pago"><select value={settings.defaultPaymentMethod} onChange={(event) => updateSetting('defaultPaymentMethod', event.target.value)} className="auth-input">{paymentMethods.map((method) => <option key={method.id} value={method.id}>{method.label}</option>)}</select></Field>
        <Field label="Estado de pago"><select value={settings.defaultPaymentStatus} onChange={(event) => updateSetting('defaultPaymentStatus', event.target.value)} className="auth-input"><option value="paid">Pagó todo</option><option value="partial">Abonó una parte</option><option value="pending">Quedó debiendo</option></select></Field>
      </DefaultsGroup>
      <DefaultsGroup title={terms.purchasePlural} description="La ganancia deseada es tu objetivo, no dinero ganado." action={last.purchase && <CopyButton onClick={() => copyDefaults({ defaultTargetProfitAmount: last.purchase.targetProfitAmount })}>Usar objetivo de última compra</CopyButton>}>
        <MoneyField label={`Ganancia deseada para nuevas ${terms.purchasePluralLower}`} value={settings.defaultTargetProfitAmount} onChange={(value) => updateSetting('defaultTargetProfitAmount', value)} />
      </DefaultsGroup>
      <DefaultsGroup title="Envíos" description="Costo: lo que pagas al repartidor. Cobro: lo que paga el cliente. Solo cuando eliges envío." action={last.delivery && <CopyButton onClick={() => copyDefaults({ defaultDeliveryCost: last.delivery.deliveryCost, defaultDeliveryCharge: last.delivery.deliveryCharge })}>Usar valores del último envío</CopyButton>}>
        <MoneyField label="Costo habitual de delivery" value={settings.defaultDeliveryCost} onChange={(value) => updateSetting('defaultDeliveryCost', value)} />
        <MoneyField label="Cobro habitual de delivery" value={settings.defaultDeliveryCharge} onChange={(value) => updateSetting('defaultDeliveryCharge', value)} />
      </DefaultsGroup>
      <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-3xl bg-cs-surface p-4 shadow-cs-card">
        <span className="min-w-0 flex-1"><b className="block text-[15px]">Avisar cuando el precio esté bajo</b><span className="block text-[13px] leading-5 text-cs-muted">Antes de registrar una venta, marca precios debajo del costo o del recomendado.</span></span>
        <input type="checkbox" checked={settings.warnBelowRecommended} onChange={(event) => updateSetting('warnBelowRecommended', event.target.checked)} className="peer sr-only" />
        <span aria-hidden="true" className="relative h-7 w-12 shrink-0 rounded-full bg-cs-line-strong transition peer-checked:bg-cs-accent peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-cs-focus after:absolute after:left-1 after:top-1 after:size-5 after:rounded-full after:bg-white after:transition peer-checked:after:translate-x-5" />
      </label>
    </>
  )
}

function CopyButton({ children, onClick }) { return <button type="button" onClick={onClick} className="summary-card mt-2 inline-flex min-h-11 items-center rounded-2xl bg-cs-accent-soft px-3 text-[13px] font-bold text-cs-on-accent-soft">{children}</button> }
function DefaultsGroup({ title, description, action, children }) {
  return (
    <article className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
      <h3 className="text-[15px] font-bold">{title}</h3>
      <p className="mt-0.5 text-[13px] leading-5 text-cs-muted">{description}</p>
      {action}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">{children}</div>
    </article>
  )
}

export default BusinessPreferencesPage
