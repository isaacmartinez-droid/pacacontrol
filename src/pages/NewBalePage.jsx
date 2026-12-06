import { useEffect, useMemo, useState } from 'react'
import { BadgeDollarSign, CircleCheck, PackageCheck, PackagePlus, Plus, Trash2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import DraftNotice from '../components/common/DraftNotice'
import FieldError from '../components/common/FieldError'
import PageHeader from '../components/common/PageHeader'
import { formatCurrency } from '../utils/currency'
import { usePacaData } from '../context/PacaDataContext'
import { getBusinessDateKey } from '../utils/dashboardFinancials'
import { getBusinessTerms } from '../utils/businessProfile'
import { closeKeyboardOnEnter } from '../utils/touch'
import { useFieldError } from '../hooks/useFieldError'
import { useFormDraft, useSavedDraft } from '../hooks/useFormDraft'
import { usePurchaseForm } from '../hooks/usePurchases'
import { isPurchaseDraft, purchaseHasContent } from '../lib/formDrafts'
import {
  calculateBaseRecommendedPrice,
  calculateRecommendedPrice,
  DEFAULT_TARGET_PROFIT,
  inventoryPricingLevels as pricingLevels,
} from '../utils/pricing'

const clean = (value) => value.trim().replace(/\s+/g, ' ')
const blankEntry = () => ({
  id: crypto.randomUUID(),
  name: '',
  quantity: '',
  damagedPieces: '0',
  damageReason: '',
  priceLevel: 'economic',
  customRecommendedPrice: '',
})
const blankOtherExpense = () => ({ id: crypto.randomUUID(), concept: '', amount: '' })
const initialForm = (settings = {}) => ({
  purchaseDate: getBusinessDateKey(new Date()),
  purchaseCost: '',
  transportCost: '0',
  otherExpenseItems: [],
  targetProfitAmount: String(settings.defaultTargetProfitAmount ?? DEFAULT_TARGET_PROFIT),
  entries: [blankEntry()],
})

function NewBalePage() {
  const { data } = usePacaData()
  const source = usePurchaseForm()
  const { isLoading } = source
  const savedDraft = useSavedDraft('purchase', isPurchaseDraft)
  const [form, setForm] = useState(() => ({ ...initialForm(data.settings), ...savedDraft?.form }))
  const [settingsApplied, setSettingsApplied] = useState(Boolean(savedDraft))
  const [registeredBale, setRegisteredBale] = useState(null)
  const [isSaving, setIsSaving] = useState(false)
  const { message: formError, fail, clear, fieldProps, textFor } = useFieldError({ paused: isSaving })
  const setFormError = (text, field) => text ? fail(text, field) : clear()
  const draft = useFormDraft('purchase', savedDraft, { form, hasContent: purchaseHasContent(form), paused: isSaving || Boolean(registeredBale) })
  const terms = getBusinessTerms(data.businessProfile)

  useEffect(() => {
    if (!isLoading && !settingsApplied) {
      setForm((current) => ({ ...current, targetProfitAmount: String(data.settings.defaultTargetProfitAmount) }))
      setSettingsApplied(true)
    }
  }, [data.settings.defaultTargetProfitAmount, isLoading, settingsApplied])

  const totals = useMemo(() => {
    const receivedPieces = form.entries.reduce((sum, entry) => sum + (Number(entry.quantity) || 0), 0)
    const damagedPieces = form.entries.reduce((sum, entry) => sum + (Number(entry.damagedPieces) || 0), 0)
    const otherExpenses = form.otherExpenseItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0)
    const totalInvestment = (Number(form.purchaseCost) || 0) + (Number(form.transportCost) || 0) + otherExpenses
    const sellablePieces = Math.max(0, receivedPieces - damagedPieces)
    const costPerPiece = sellablePieces ? totalInvestment / sellablePieces : 0
    const targetProfitAmount = Number(form.targetProfitAmount) || 0
    return {
      receivedPieces,
      damagedPieces,
      totalInvestment,
      sellablePieces,
      costPerPiece,
      targetProfitAmount,
      otherExpenses,
      baseRecommendedPrice: calculateBaseRecommendedPrice(costPerPiece, targetProfitAmount, sellablePieces),
    }
  }, [form])

  const recommendationFor = (entry) => {
    const category = source.categories.find((item) => clean(item.name).toLocaleLowerCase('es') === clean(entry.name).toLocaleLowerCase('es'))
    return calculateRecommendedPrice({
      unitCost: totals.costPerPiece,
      targetProfit: totals.targetProfitAmount,
      sellablePieces: totals.sellablePieces,
      priceLevel: entry.priceLevel,
      customPrice: entry.customRecommendedPrice,
      categoryPrices: category?.prices,
    })
  }
  const projectedRevenue = form.entries.reduce((sum, entry) => {
    const sellable = Math.max(0, (Number(entry.quantity) || 0) - (Number(entry.damagedPieces) || 0))
    return sum + sellable * recommendationFor(entry)
  }, 0)
  const projectedProfit = projectedRevenue - totals.totalInvestment

  const update = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }))
    setFormError('')
  }
  const updateEntry = (id, field, value) => {
    setForm((current) => ({
      ...current,
      entries: current.entries.map((item) => item.id === id ? {
        ...item,
        [field]: value,
        ...(field === 'priceLevel' && value !== 'custom' ? { customRecommendedPrice: '' } : {}),
      } : item),
    }))
    setFormError('')
  }
  const addEntry = () => setForm((current) => ({ ...current, entries: [...current.entries, blankEntry()] }))
  const removeEntry = (id) => setForm((current) => current.entries.length === 1
    ? current
    : { ...current, entries: current.entries.filter((item) => item.id !== id) })
  const addOtherExpense = () => setForm((current) => ({ ...current, otherExpenseItems: [...current.otherExpenseItems, blankOtherExpense()] }))
  const updateOtherExpense = (id, field, value) => {
    setForm((current) => ({
      ...current,
      otherExpenseItems: current.otherExpenseItems.map((item) => item.id === id ? { ...item, [field]: value } : item),
    }))
    setFormError('')
  }
  const removeOtherExpense = (id) => setForm((current) => ({
    ...current,
    otherExpenseItems: current.otherExpenseItems.filter((item) => item.id !== id),
  }))

  function startNewPurchase() {
    draft.clear()
    setRegisteredBale(null)
    setFormError('')
    setForm(initialForm(data.settings))
    window.scrollTo(0, 0)
  }

  // Con la API, un envío sin confirmar se repite igual antes de editar nada.
  const isLocked = source.canResend && draft.notice === 'uncertain' && Boolean(draft.getPendingRequest())

  async function submit(event) {
    event.preventDefault()
    if (isLocked) return send(null, draft.getPendingRequest())
    const purchaseCost = Number(form.purchaseCost) || 0
    const targetProfitAmount = Number(form.targetProfitAmount) || 0
    if (!form.purchaseDate || purchaseCost <= 0) return setFormError('Selecciona la fecha e ingresa el costo de compra.', form.purchaseDate ? 'purchaseCost' : 'purchaseDate')
    if (targetProfitAmount < 0) return setFormError('La ganancia deseada no puede ser negativa.', 'targetProfitAmount')

    const otherExpenseItems = []
    for (const [index, item] of form.otherExpenseItems.entries()) {
      const concept = clean(item.concept)
      const amount = Number(item.amount)
      if (!concept || concept.length > 160 || !Number.isFinite(amount) || amount <= 0) {
        return setFormError('Cada otro gasto necesita un concepto y un monto mayor que cero.', `otherExpenseItems[${index}].${concept ? 'amount' : 'concept'}`)
      }
      otherExpenseItems.push({ concept, amount })
    }

    const names = new Set()
    const categoryEntries = []
    for (const [index, entry] of form.entries.entries()) {
      const at = (field) => `categoryEntries[${index}].${field}`
      const name = clean(entry.name)
      const quantity = Number(entry.quantity) || 0
      const damagedPieces = Number(entry.damagedPieces) || 0
      const damageReason = clean(entry.damageReason)
      const customRecommendedPrice = Number(entry.customRecommendedPrice) || 0
      if (!name || quantity < 1) return setFormError(`Cada categoría necesita nombre y al menos ${terms.inventoryUnitSingularLower}.`, at(name ? 'quantity' : 'name'))
      if (name.length > 80 || names.has(name.toLocaleLowerCase('es'))) return setFormError('No repitas categorías y usa nombres de hasta 80 caracteres.', at('name'))
      if (damagedPieces < 0 || damagedPieces > quantity) return setFormError(`Revisa los daños de ${name}.`, at('damagedPieces'))
      if (damagedPieces > 0 && !damageReason) return setFormError(`Escribe el motivo del daño en ${name}.`, at('damageReason'))
      if (entry.priceLevel === 'custom' && customRecommendedPrice <= 0) return setFormError(`Escribe el precio personalizado de ${name}.`, at('customRecommendedPrice'))
      names.add(name.toLocaleLowerCase('es'))
      categoryEntries.push({
        name,
        quantity,
        damagedPieces,
        damageReason,
        priceLevel: entry.priceLevel,
        customRecommendedPrice,
        recommendedPrice: recommendationFor(entry),
      })
    }

    const values = {
      purchaseDate: form.purchaseDate,
      purchaseCost,
      transportCost: Number(form.transportCost) || 0,
      otherExpenseItems,
      receivedPieces: totals.receivedPieces,
      targetProfitAmount,
      categoryEntries,
    }
    await send(values, source.createRequest(values))
  }

  async function send(values, request) {
    setIsSaving(true)
    setFormError('')
    draft.markSubmitted(request)
    try {
      const bale = await source.submitPurchase(values, request)
      draft.clear()
      window.scrollTo(0, 0)
      setRegisteredBale({ ...bale, ...totals })
    } catch (error) {
      draft.markFailed(source.isRejected(error))
      setFormError(error.message || `No fue posible registrar ${terms.purchaseSingularLower}.`, error.field)
    } finally {
      setIsSaving(false)
    }
  }

  if (registeredBale) return <Confirmation bale={registeredBale} terms={terms} onAgain={startNewPurchase} />

  return <div>
    <PageHeader eyebrow="Nueva inversión" title={`Registrar ${terms.purchaseSingularLower}`} description="Registra costos, categorías y cantidades para calcular precios recomendados." backTo="/pacas" />
    <div className="page-content py-6 md:py-8">
      <DraftNotice notice={draft.notice} listPath="/pacas" listLabel={`Ver ${terms.purchasePluralLower}`} onDiscard={startNewPurchase} onResend={isLocked ? () => send(null, draft.getPendingRequest()) : undefined} disabled={isSaving} />
      <form className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(19rem,0.65fr)] lg:gap-8" onSubmit={submit} onKeyDown={closeKeyboardOnEnter}>
        <div inert={isLocked || isSaving} className={`space-y-5 ${isLocked ? 'opacity-60' : ''}`}>
          <section className="rounded-3xl bg-white p-5 shadow-soft ring-1 ring-slate-100 sm:p-6">
            <div className="flex items-start gap-3"><span className="grid size-11 place-items-center rounded-2xl bg-brand-50 text-brand-700"><PackagePlus size={21} /></span><div><h2 className="text-lg font-extrabold text-slate-900">Datos de la compra</h2><p className="mt-1 text-sm text-slate-500">Incluye todos los costos para calcular el costo real.</p></div></div>
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <Field label="Fecha de compra" error={textFor('purchaseDate')}><input {...fieldProps('purchaseDate')} type="date" required value={form.purchaseDate} onChange={(event) => update('purchaseDate', event.target.value)} className="sale-input" /></Field>
              <Money inputProps={fieldProps('purchaseCost')} error={textFor('purchaseCost')} label="Costo de compra" required value={form.purchaseCost} onChange={(event) => update('purchaseCost', event.target.value)} />
              <Money inputProps={fieldProps('transportCost')} error={textFor('transportCost')} label="Transporte" value={form.transportCost} onChange={(event) => update('transportCost', event.target.value)} />
              <Money inputProps={fieldProps('targetProfitAmount')} error={textFor('targetProfitAmount')} label={`Ganancia deseada para ${terms.purchaseSingularLower}`} required value={form.targetProfitAmount} onChange={(event) => update('targetProfitAmount', event.target.value)} />
              <p className="self-end pb-3 text-xs leading-5 text-slate-500">El sistema reparte este monto entre todo el inventario vendible para recomendar el precio unitario.</p>
            </div>
            <div className="mt-5 rounded-2xl border border-slate-200 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div><h3 className="font-extrabold text-slate-900">Otros gastos de la compra</h3><p className="mt-1 text-xs text-slate-500">Registra qué se pagó y cuánto. El total se calcula automáticamente.</p></div>
                <button type="button" onClick={addOtherExpense} className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-brand-50 px-3 text-sm font-extrabold text-brand-800"><Plus size={16} />Agregar otro gasto</button>
              </div>
              {form.otherExpenseItems.length === 0 ? <p className="mt-4 rounded-xl bg-slate-50 p-3 text-sm text-slate-500">No hay otros gastos en esta compra.</p> : <div className="mt-4 space-y-3">{form.otherExpenseItems.map((item, index) => <div key={item.id} className="grid items-end gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-[minmax(0,1fr)_12rem_auto]">
                <Field label={`Concepto de otro gasto ${index + 1}`} error={textFor(`otherExpenseItems[${index}].concept`)}><input {...fieldProps(`otherExpenseItems[${index}].concept`)} maxLength="160" value={item.concept} onChange={(event) => updateOtherExpense(item.id, 'concept', event.target.value)} placeholder="Ej. Empaque o carga" className="sale-input" /></Field>
                <Money inputProps={fieldProps(`otherExpenseItems[${index}].amount`)} error={textFor(`otherExpenseItems[${index}].amount`)} label={`Monto de otro gasto ${index + 1}`} value={item.amount} onChange={(event) => updateOtherExpense(item.id, 'amount', event.target.value)} required />
                <button type="button" onClick={() => removeOtherExpense(item.id)} aria-label={`Quitar otro gasto ${index + 1}`} className="mb-1 grid size-11 place-items-center rounded-xl text-coral-600 hover:bg-red-50"><Trash2 size={18} /></button>
              </div>)}</div>}
              <p className="mt-4 text-right text-sm font-extrabold text-brand-900">Total de otros gastos: {formatCurrency(totals.otherExpenses)}</p>
            </div>
          </section>

          <section className="rounded-3xl bg-white p-5 shadow-soft ring-1 ring-slate-100 sm:p-6">
            <div className="flex items-start justify-between gap-3"><div><h2 className="text-lg font-extrabold text-slate-900">Clasificación del inventario</h2><p className="mt-1 text-sm text-slate-500">Escribe tus categorías o reutiliza las que ya registraste. Cada una puede tener un nivel de precio diferente.</p></div><button type="button" onClick={addEntry} className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl bg-brand-50 px-3 text-sm font-extrabold text-brand-800"><Plus size={16} />Agregar más</button></div>
            <datalist id="categories">{source.suggestedCategories.map((category) => <option key={category.id} value={category.name} />)}</datalist>
            <div className="mt-5 space-y-4">{form.entries.map((entry, index) => {
              const recommendedPrice = recommendationFor(entry)
              const at = (field) => `categoryEntries[${index}].${field}`
              return <div key={entry.id} className="rounded-2xl border border-slate-200 p-4">
                <div className="mb-3 flex items-center justify-between"><b className="text-sm text-slate-700">Categoría {index + 1}</b>{form.entries.length > 1 && <button type="button" onClick={() => removeEntry(entry.id)} className="grid size-11 place-items-center text-coral-600" aria-label="Quitar categoría"><Trash2 size={18} /></button>}</div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Nombre" error={textFor(at('name'))}><input {...fieldProps(at('name'))} list="categories" placeholder="Escribe una categoría" value={entry.name} onChange={(event) => updateEntry(entry.id, 'name', event.target.value)} className="sale-input" /></Field>
                  <Field label={terms.inventoryUnitPlural} error={textFor(at('quantity'))}><input {...fieldProps(at('quantity'))} type="number" inputMode="numeric" enterKeyHint="done" min="1" value={entry.quantity} onChange={(event) => updateEntry(entry.id, 'quantity', event.target.value)} className="sale-input" /></Field>
                  <Field label="Dañadas" error={textFor(at('damagedPieces'))}><input {...fieldProps(at('damagedPieces'))} type="number" inputMode="numeric" enterKeyHint="done" min="0" max={Number(entry.quantity) || undefined} value={entry.damagedPieces} onChange={(event) => updateEntry(entry.id, 'damagedPieces', event.target.value)} className="sale-input" /></Field>
                </div>
                {Number(entry.damagedPieces) > 0 && <div className="mt-3"><Field label="Motivo del daño" error={textFor(at('damageReason'))}><input {...fieldProps(at('damageReason'))} placeholder="Ej. Manchas" value={entry.damageReason} onChange={(event) => updateEntry(entry.id, 'damageReason', event.target.value)} className="sale-input" /></Field></div>}
                <div className="mt-3 grid items-end gap-3 sm:grid-cols-2">
                  <Field label="Nivel de precio"><select value={entry.priceLevel} onChange={(event) => updateEntry(entry.id, 'priceLevel', event.target.value)} className="sale-input">{pricingLevels.map((level) => <option key={level.id} value={level.id}>{level.label}</option>)}</select></Field>
                  {entry.priceLevel === 'custom' ? <Money inputProps={fieldProps(at('customRecommendedPrice'))} error={textFor(at('customRecommendedPrice'))} label="Precio recomendado personalizado" required value={entry.customRecommendedPrice} onChange={(event) => updateEntry(entry.id, 'customRecommendedPrice', event.target.value)} /> : <div className="rounded-2xl bg-brand-50 p-4"><p className="text-xs font-bold text-brand-700">Precio recomendado</p><p className="mt-1 text-2xl font-extrabold text-brand-950">{recommendedPrice ? formatCurrency(recommendedPrice) : '—'}</p></div>}
                </div>
                {entry.priceLevel === 'custom' && Number(entry.customRecommendedPrice) > 0 && Number(entry.customRecommendedPrice) < totals.costPerPiece && <p className="mt-3 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">Este precio personalizado está debajo del costo real y produciría pérdida.</p>}
              </div>
            })}</div>
          </section>
        </div>

        <aside className="rounded-3xl bg-brand-950 p-5 text-white shadow-lg shadow-brand-950/15 lg:sticky lg:top-8 sm:p-6">
          <div className="flex items-center gap-3"><span className="grid size-11 place-items-center rounded-2xl bg-white/10"><BadgeDollarSign size={21} /></span><b>Resumen de inversión</b></div>
          <dl className="mt-6 space-y-4 border-y border-white/10 py-5 text-sm"><Row label="Categorías" value={form.entries.length} /><Row label={`${terms.inventoryUnitPlural} recibidos`} value={totals.receivedPieces} /><Row label="Con daños" value={totals.damagedPieces} /><Row label="Disponibles" value={totals.sellablePieces} /><Row label={`Costo mínimo por ${terms.inventoryUnitSingularLower}`} value={totals.sellablePieces ? formatCurrency(totals.costPerPiece) : '—'} /><Row label="Ganancia objetivo" value={formatCurrency(totals.targetProfitAmount)} /><Row label="Precio base recomendado" value={totals.baseRecommendedPrice ? formatCurrency(totals.baseRecommendedPrice) : '—'} /><Row label="Venta proyectada" value={formatCurrency(projectedRevenue)} /><Row label="Ganancia estimada en córdobas" value={formatCurrency(projectedProfit)} /></dl>
          <p className="mt-5 text-3xl font-extrabold">{formatCurrency(totals.totalInvestment)}</p>
          {formError && <p role="alert" className="mt-4 rounded-xl bg-coral-500/15 p-3 text-sm font-semibold">{formError}</p>}
          <button type="submit" disabled={isSaving || isLoading} className="mt-6 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-white px-5 text-sm font-extrabold text-brand-950 disabled:opacity-60"><PackageCheck size={19} />{isSaving ? 'Guardando…' : isLocked ? 'Comprobar envío' : `Registrar ${terms.purchaseSingularLower}`}</button>
        </aside>
      </form>
    </div>
  </div>
}

const Field = ({ label, error, children }) => <div><label className="block text-sm font-bold text-slate-700"><span className="mb-2 block">{label}</span>{children}</label><FieldError>{error}</FieldError></div>
const Money = ({ label, error, inputProps, value, onChange, required }) => <Field label={label} error={error}><div className="relative"><span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-4 text-slate-400">C$</span><input {...inputProps} type="number" inputMode="decimal" enterKeyHint="done" min="0" step="0.01" required={required} value={value} onChange={onChange} className="sale-input sale-input--currency" /></div></Field>
const Row = ({ label, value }) => <div className="flex justify-between gap-3"><dt className="text-brand-200">{label}</dt><dd className="text-right font-bold">{value}</dd></div>

function Confirmation({ bale, onAgain, terms }) {
  return <div className="page-content py-6"><section className="mx-auto max-w-2xl rounded-3xl bg-white p-8 text-center shadow-soft"><span className="mx-auto grid size-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-700"><CircleCheck size={28} /></span><p className="mt-4 font-bold text-emerald-700">Registro completado</p><h2 className="mt-1 text-2xl font-extrabold">{bale.code}</h2><p className="mt-3 text-slate-600">{bale.receivedPieces} {terms.inventoryUnitPluralLower} distribuidos en: {bale.categoryNames.join(', ')}.</p><p className="mt-2 font-bold">Disponibles: {bale.sellablePieces} · Inversión: {formatCurrency(bale.totalInvestment)}</p><p className="mt-2 text-sm text-brand-800">Precio base recomendado: <b>{formatCurrency(bale.baseRecommendedPrice)}</b></p><div className="mt-6 flex justify-center gap-3"><button onClick={onAgain} className="rounded-xl bg-brand-950 px-5 py-3 font-bold text-white">Registrar otra</button><Link to="/pacas" className="rounded-xl border px-5 py-3 font-bold">Ver {terms.purchasePluralLower}</Link></div></section></div>
}

export default NewBalePage
