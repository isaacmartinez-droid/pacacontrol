import { useEffect, useMemo, useState } from 'react'
import { Boxes, ChevronDown, CircleCheck, LoaderCircle, Plus, Shapes, Trash2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import DraftNotice from '../components/common/DraftNotice'
import PageHeader from '../components/common/PageHeader'
import { Card, Field, MoneyField, ModeChoice, StickySubmit, SummaryRow } from '../components/sales/SaleFormParts'
import ProductPurchaseForm from '../components/purchases/ProductPurchaseForm'
import { formatCurrency } from '../utils/currency'
import { usePacaData } from '../context/PacaDataContext'
import { isApiConfigured } from '../lib/api'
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
import { friendlyErrorMessage } from '../utils/errorMessages'

const clean = (value) => value.trim().replace(/\s+/g, ' ')
const blankEntry = () => ({
  id: crypto.randomUUID(),
  name: '',
  quantity: '',
  damagedPieces: '0',
  damageReason: '',
  priceLevel: '',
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
  const [showPurchaseExtras, setShowPurchaseExtras] = useState(false)
  const terms = getBusinessTerms(data.businessProfile)
  // Lote o por producto: sin preselección cuando el negocio trabaja de las dos formas;
  // si en la configuración dijo que diferencia variantes, empieza por producto.
  const inventoryMode = data.businessProfile?.inventoryMode
  const [purchaseMode, setPurchaseMode] = useState(null)
  // Con la API en Go aún no hay compras por producto: solo lote.
  const effectiveMode = isApiConfigured ? 'batch' : purchaseMode ?? (inventoryMode === 'units' || (data.businessProfile?.tracksVariants && !savedDraft) ? 'units' : inventoryMode === 'both' ? null : 'batch')
  const { message: formError, fail, clear, fieldProps, textFor } = useFieldError({ paused: isSaving })
  const setFormError = (text, field) => text ? fail(text, field) : clear()
  const draft = useFormDraft('purchase', savedDraft, { form, hasContent: purchaseHasContent(form), paused: isSaving || Boolean(registeredBale) })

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
    if (!entry.priceLevel) return 0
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
      if (damagedPieces > 0 && !damageReason) return setFormError(`Escribe por qué no se pueden vender en ${name}.`, at('damageReason'))
      if (!entry.priceLevel) return setFormError(`Elige el nivel de precio de ${name}.`, at('priceLevel'))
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
      setFormError(friendlyErrorMessage(error, `No fue posible registrar ${terms.purchaseSingularLower}.`), error.field)
    } finally {
      setIsSaving(false)
    }
  }

  if (registeredBale) return <Confirmation bale={registeredBale} terms={terms} onAgain={startNewPurchase} />

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title={`Registrar ${terms.purchaseSingularLower}`} backTo="/pacas" />
      <div className="page-content pb-[calc(6.5rem+env(safe-area-inset-bottom))] pt-3 lg:pb-8">
        {!isApiConfigured && <div className="mb-4 max-w-xl">
          <ModeChoice label="Tipo de compra" title="¿Cómo compraste?" value={effectiveMode} onChange={setPurchaseMode} options={[
            { id: 'batch', label: 'Lote', icon: Boxes, hint: 'Mercadería mezclada, un solo precio por todo' },
            { id: 'units', label: 'Por producto', icon: Shapes, hint: 'Cada producto con su cantidad y costo' },
          ]} />
        </div>}
        {effectiveMode === 'units' && <ProductPurchaseForm terms={terms} />}
        {effectiveMode === 'batch' && <DraftNotice notice={draft.notice} listPath="/pacas" listLabel={`Ver ${terms.purchasePluralLower}`} onDiscard={startNewPurchase} onResend={isLocked ? () => send(null, draft.getPendingRequest()) : undefined} disabled={isSaving} />}
        {effectiveMode === 'batch' && <form className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,22rem)] lg:gap-6" onSubmit={submit} onKeyDown={closeKeyboardOnEnter}>
          <div inert={isLocked || isSaving} className={`min-w-0 space-y-4 ${isLocked ? 'opacity-60' : ''}`}>
            <Card title="¿Cuánto te costó?">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Fecha de compra" error={textFor('purchaseDate')}><input {...fieldProps('purchaseDate')} type="date" required value={form.purchaseDate} onChange={(event) => update('purchaseDate', event.target.value)} className="auth-input" /></Field>
                <MoneyField inputProps={fieldProps('purchaseCost')} error={textFor('purchaseCost')} label="Costo de compra" required value={form.purchaseCost} onChange={(value) => update('purchaseCost', value)} />
              </div>
              {!(showPurchaseExtras || Number(form.transportCost) > 0 || form.otherExpenseItems.length > 0) ? (
                <button type="button" onClick={() => setShowPurchaseExtras(true)} className="summary-card mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-2xl px-1 text-[13px] font-bold text-cs-accent"><Plus aria-hidden="true" size={15} />Agregar transporte u otros gastos</button>
              ) : (
              <>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <MoneyField inputProps={fieldProps('transportCost')} error={textFor('transportCost')} label="Transporte" value={form.transportCost} onChange={(value) => update('transportCost', value)} />
              </div>
              <div className="mt-4 rounded-2xl bg-cs-sunken p-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold">Otros gastos de la compra</h3>
                  <button type="button" onClick={addOtherExpense} className="summary-card inline-flex min-h-11 items-center gap-1.5 rounded-2xl bg-cs-surface px-3 text-[13px] font-bold text-cs-accent ring-1 ring-cs-line"><Plus aria-hidden="true" size={15} />Agregar otro gasto</button>
                </div>
                {form.otherExpenseItems.length === 0 ? <p className="mt-2 text-[13px] text-cs-muted">Empaque, carga, comisión… Agrega solo lo que pagaste.</p> : (
                  <div className="mt-3 space-y-3">
                    {form.otherExpenseItems.map((item, index) => (
                      <div key={item.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_11rem_auto]">
                        <div className="col-span-2 sm:col-span-1"><Field label={`Concepto de otro gasto ${index + 1}`} error={textFor(`otherExpenseItems[${index}].concept`)}><input {...fieldProps(`otherExpenseItems[${index}].concept`)} maxLength="160" value={item.concept} onChange={(event) => updateOtherExpense(item.id, 'concept', event.target.value)} placeholder="Ej. Empaque o carga" className="auth-input" /></Field></div>
                        <MoneyField inputProps={fieldProps(`otherExpenseItems[${index}].amount`)} error={textFor(`otherExpenseItems[${index}].amount`)} label={`Monto de otro gasto ${index + 1}`} required value={item.amount} onChange={(value) => updateOtherExpense(item.id, 'amount', value)} />
                        <button type="button" onClick={() => removeOtherExpense(item.id)} aria-label={`Quitar otro gasto ${index + 1}`} className="summary-card mb-1 grid size-11 place-items-center rounded-full text-cs-danger hover:bg-cs-danger-soft"><Trash2 aria-hidden="true" size={18} /></button>
                      </div>
                    ))}
                  </div>
                )}
                {totals.otherExpenses > 0 && <p className="mt-3 text-right text-[13px] text-cs-muted">Total de otros gastos <b className="text-cs-ink tabular-nums">{formatCurrency(totals.otherExpenses)}</b></p>}
              </div>
              </>
              )}
            </Card>

            <Card title="¿Qué compraste?" action={<button type="button" onClick={addEntry} className="summary-card inline-flex min-h-11 items-center gap-1.5 rounded-2xl bg-cs-accent-soft px-3.5 text-[13px] font-bold text-cs-on-accent-soft hover:bg-[#c8ebe9]"><Plus aria-hidden="true" size={16} strokeWidth={2.6} />Otra categoría</button>}>
              <datalist id="categories">{source.suggestedCategories.map((category) => <option key={category.id} value={category.name} />)}</datalist>
              <div className="space-y-3">
                {form.entries.map((entry, index) => {
                  const recommendedPrice = recommendationFor(entry)
                  const at = (field) => `categoryEntries[${index}].${field}`
                  return (
                    <article key={entry.id} className={`space-y-3 ${form.entries.length > 1 ? 'rounded-3xl bg-cs-sunken/60 p-3 sm:p-4' : ''}`}>
                      {form.entries.length > 1 && <div className="flex items-center justify-between gap-3"><h3 className="text-sm font-extrabold">Categoría {index + 1}</h3><button type="button" onClick={() => removeEntry(entry.id)} className="summary-card grid size-11 place-items-center rounded-full text-cs-danger hover:bg-cs-danger-soft" aria-label={`Quitar categoría ${index + 1}`}><Trash2 aria-hidden="true" size={18} /></button></div>}
                      <div className="grid grid-cols-[minmax(0,1fr)_7.5rem] gap-3">
                        <Field label="Nombre" error={textFor(at('name'))}><input {...fieldProps(at('name'))} list="categories" placeholder="Ej. Pantalones" value={entry.name} onChange={(event) => updateEntry(entry.id, 'name', event.target.value)} className="auth-input" /></Field>
                        <Field label={terms.inventoryUnitPlural} error={textFor(at('quantity'))}><input {...fieldProps(at('quantity'))} type="number" enterKeyHint="done" min="1" inputMode="numeric" value={entry.quantity} onChange={(event) => updateEntry(entry.id, 'quantity', event.target.value)} className="auth-input text-[17px] font-extrabold" /></Field>
                      </div>
                      {entry.showDamage || Number(entry.damagedPieces) > 0
                        ? <Field label="No se pueden vender" error={textFor(at('damagedPieces'))}><input {...fieldProps(at('damagedPieces'))} type="number" enterKeyHint="done" min="0" inputMode="numeric" max={Number(entry.quantity) || undefined} value={entry.damagedPieces} onChange={(event) => updateEntry(entry.id, 'damagedPieces', event.target.value)} className="auth-input text-[17px] font-extrabold" /></Field>
                        : <button type="button" onClick={() => updateEntry(entry.id, 'showDamage', true)} className="summary-card inline-flex min-h-11 items-center gap-1.5 rounded-2xl px-1 text-[13px] font-bold text-cs-accent"><Plus aria-hidden="true" size={15} />¿Hay {terms.inventoryUnitPluralLower} que no se pueden vender?</button>}
                      {Number(entry.damagedPieces) > 0 && <Field label="Motivo" error={textFor(at('damageReason'))}><input {...fieldProps(at('damageReason'))} placeholder="Ej. Manchas, rotas o vencidas" value={entry.damageReason} onChange={(event) => updateEntry(entry.id, 'damageReason', event.target.value)} className="auth-input" /></Field>}
                      <div className="grid items-end gap-3 sm:grid-cols-2">
                        <Field label="Nivel de precio" error={textFor(at('priceLevel'))}><select {...fieldProps(at('priceLevel'))} value={entry.priceLevel} onChange={(event) => updateEntry(entry.id, 'priceLevel', event.target.value)} className={`auth-input ${entry.priceLevel ? '' : 'text-cs-muted'}`}><option value="" disabled>Elige…</option>{pricingLevels.map((level) => <option key={level.id} value={level.id}>{level.label}</option>)}</select></Field>
                        {entry.priceLevel === 'custom'
                          ? <MoneyField inputProps={fieldProps(at('customRecommendedPrice'))} error={textFor(at('customRecommendedPrice'))} label="Precio recomendado personalizado" required value={entry.customRecommendedPrice} onChange={(value) => updateEntry(entry.id, 'customRecommendedPrice', value)} />
                          : <p className="flex min-h-[3.25rem] items-center justify-between gap-3 rounded-2xl bg-cs-accent-soft px-4"><span className="text-[13px] font-semibold text-cs-on-accent-soft">Precio recomendado</span><b className="text-xl tabular-nums text-cs-on-accent-soft">{recommendedPrice ? formatCurrency(recommendedPrice) : '—'}</b></p>}
                      </div>
                      {entry.priceLevel === 'custom' && Number(entry.customRecommendedPrice) > 0 && Number(entry.customRecommendedPrice) < totals.costPerPiece && <p className="rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger">Este precio está debajo del costo real y produciría pérdida.</p>}
                    </article>
                  )
                })}
              </div>
            </Card>

            <Card title="¿Cuánto quieres ganar?">
              <MoneyField inputProps={fieldProps('targetProfitAmount')} error={textFor('targetProfitAmount')} label={`Ganancia deseada para ${terms.purchaseSingularLower}`} required value={form.targetProfitAmount} onChange={(value) => update('targetProfitAmount', value)} />
              {Number(form.purchaseCost) > 0 && (
                <div className="mt-3 flex flex-wrap gap-2" aria-label="Ganancia rápida">
                  {[30, 50, 100].map((percent) => {
                    const amount = Math.round(totals.totalInvestment * percent / 100)
                    return <button key={percent} type="button" onClick={() => update('targetProfitAmount', String(amount))} className={`summary-card min-h-11 rounded-2xl px-3.5 text-[13px] font-bold ring-1 ${Number(form.targetProfitAmount) === amount ? 'bg-cs-accent-soft text-cs-on-accent-soft ring-cs-accent' : 'bg-cs-surface text-cs-ink ring-cs-line'}`}>{percent} % · {formatCurrency(amount)}</button>
                  })}
                </div>
              )}
              {Number(form.purchaseCost) > 0 && (Number(form.targetProfitAmount) || 0) === 0
                ? <p className="mt-2 rounded-2xl bg-cs-danger-soft p-3 text-[13px] font-semibold leading-5 text-cs-danger">Con ganancia en 0, el precio recomendado será igual a tu costo: no ganarías nada.</p>
                : <p className="mt-2 text-[13px] leading-5 text-cs-muted">Se reparte entre las {terms.inventoryUnitPluralLower} que se pueden vender para calcular el precio recomendado.</p>}
            </Card>
          </div>

          <aside className="rounded-3xl bg-cs-surface p-5 shadow-cs-card lg:sticky lg:top-6">
            <h2 className="text-[17px] font-bold">Resumen</h2>
            <div className="mt-3 rounded-2xl bg-cs-panel p-4 text-white">
              <p className="text-xs font-bold uppercase tracking-[0.06em] text-cs-on-panel-muted">Inversión total</p>
              <p className="mt-1 text-[2rem] font-extrabold leading-9 tabular-nums">{formatCurrency(totals.totalInvestment)}</p>
              <p className="mt-1 text-[13px] text-cs-on-panel-muted">{totals.sellablePieces} {totals.sellablePieces === 1 ? terms.inventoryUnitSingularLower : terms.inventoryUnitPluralLower} para vender{totals.damagedPieces > 0 ? ` · ${totals.damagedPieces} dañadas` : ''}</p>
            </div>
            <dl className="mt-3 space-y-2 text-[15px]">
              <SummaryRow label={`Costo por ${terms.inventoryUnitSingularLower}`} value={totals.sellablePieces ? formatCurrency(totals.costPerPiece) : '—'} />
              <SummaryRow label="Precio base recomendado" value={totals.baseRecommendedPrice ? formatCurrency(totals.baseRecommendedPrice) : '—'} />
              <SummaryRow label="Ganancia si vendes todo" value={`${projectedProfit < 0 ? '−' : ''}${formatCurrency(Math.abs(projectedProfit))}`} danger={projectedProfit < 0} />
            </dl>
            <details className="group mt-2">
              <summary className="summary-card flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-xl text-[13px] font-bold text-cs-accent"><ChevronDown aria-hidden="true" className="transition group-open:rotate-180" size={16} />Ver desglose</summary>
              <dl className="space-y-1.5 pb-1 text-[13px] text-cs-muted">
                <SummaryRow small label="Categorías" value={form.entries.length} />
                <SummaryRow small label={`${terms.inventoryUnitPlural} recibidas`} value={totals.receivedPieces} />
                <SummaryRow small label="Con daños" value={totals.damagedPieces} />
                <SummaryRow small label="Ganancia deseada" value={formatCurrency(totals.targetProfitAmount)} />
                <SummaryRow small label="Venta proyectada" value={formatCurrency(projectedRevenue)} />
              </dl>
            </details>
            {formError && <p role="alert" className="mt-3 rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger">{formError}</p>}
            <StickySubmit totalLabel="Inversión" total={formatCurrency(totals.totalInvestment)}>
              <button type="submit" disabled={isSaving || isLoading} className="auth-primary ml-auto inline-flex min-h-[3.25rem] flex-1 items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-60 lg:w-full">
                {isSaving && <LoaderCircle aria-hidden="true" className="animate-spin" size={18} />}{isSaving ? 'Guardando…' : `Registrar ${terms.purchaseSingularLower}`}
              </button>
            </StickySubmit>
          </aside>
        </form>}
      </div>
    </div>
  )
}

function Confirmation({ bale, onAgain, terms }) {
  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title={`Registrar ${terms.purchaseSingularLower}`} backTo="/pacas" />
      <div className="page-content py-4">
        <section className="mx-auto max-w-xl rounded-3xl bg-cs-surface p-5 text-center shadow-cs-card sm:p-7">
          <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-cs-success-soft text-cs-success"><CircleCheck aria-hidden="true" size={28} /></span>
          <p className="mt-4 text-sm font-bold text-cs-success">Registro completado</p>
          <h2 className="mt-1 text-2xl font-extrabold">{bale.code}</h2>
          <p className="mt-2 text-[15px] text-cs-muted">{bale.receivedPieces} {terms.inventoryUnitPluralLower} en: {bale.categoryNames.join(', ')}.</p>
          <dl className="mt-5 grid grid-cols-2 gap-2 text-left">
            <div className="rounded-2xl bg-cs-sunken p-3"><dt className="text-xs text-cs-muted">Inversión</dt><dd className="mt-0.5 text-lg font-extrabold tabular-nums">{formatCurrency(bale.totalInvestment)}</dd></div>
            <div className="rounded-2xl bg-cs-sunken p-3"><dt className="text-xs text-cs-muted">Para vender</dt><dd className="mt-0.5 text-lg font-extrabold tabular-nums">{bale.sellablePieces}</dd></div>
            <div className="col-span-2 rounded-2xl bg-cs-accent-soft p-3"><dt className="text-xs text-cs-on-accent-soft">Precio base recomendado</dt><dd className="mt-0.5 text-lg font-extrabold tabular-nums text-cs-on-accent-soft">{formatCurrency(bale.baseRecommendedPrice)}</dd></div>
          </dl>
          <div className="mt-6 grid gap-2 sm:grid-cols-2">
            <button type="button" onClick={onAgain} className="auth-primary min-h-[3.25rem] rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover">Registrar otra</button>
            <Link to="/pacas" className="summary-card inline-flex min-h-[3.25rem] items-center justify-center rounded-2xl px-5 text-[15px] font-bold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft">Ver {terms.purchasePluralLower}</Link>
          </div>
        </section>
      </div>
    </div>
  )
}

export default NewBalePage
