import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CircleCheck, CreditCard, PackageCheck, PackageX, Plus, ShoppingBag, Store, Trash2, Truck, Users } from 'lucide-react'
import { Link } from 'react-router-dom'
import DraftNotice from '../components/common/DraftNotice'
import EmptyState from '../components/common/EmptyState'
import LoadNotice from '../components/common/LoadNotice'
import PageHeader from '../components/common/PageHeader'
import CustomerPicker from '../components/sales/CustomerPicker'
import { formatCurrency } from '../utils/currency'
import { usePacaData } from '../context/PacaDataContext'
import { getBusinessTerms, inventoryQuantityLabel } from '../utils/businessProfile'
import { closeKeyboardOnEnter } from '../utils/touch'
import { summarizePriceLines } from '../utils/pricing'
import { useFieldError } from '../hooks/useFieldError'
import { useFormDraft, useSavedDraft } from '../hooks/useFormDraft'
import { useSaleForm } from '../hooks/useSaleForm'
import { isSaleDraft, saleHasContent } from '../lib/formDrafts'

export const paymentMethods = [
  { id: 'cash', label: 'Efectivo' },
  { id: 'transfer', label: 'Transferencia' },
  { id: 'card', label: 'Tarjeta' },
  { id: 'other', label: 'Otro' },
]

const blankPriceLine = (unitPrice = '') => ({ id: crypto.randomUUID(), quantity: 1, unitPrice })
const blankItem = (categoryId = '') => ({ id: crypto.randomUUID(), categoryId, baleInventoryId: '', priceLines: [blankPriceLine()] })
const initialSaleForm = (settings = {}, categoryId = '') => ({
  items: [blankItem(categoryId)],
  customerId: 'walk-in',
  customerName: '',
  newCustomerName: '',
  newCustomerPhone: '',
  fulfillmentMethod: 'pickup',
  deliveryCost: settings.defaultDeliveryCost ?? 0,
  deliveryCharge: settings.defaultDeliveryCharge ?? 0,
  paymentStatus: settings.defaultPaymentStatus ?? 'paid',
  paymentMethod: settings.defaultPaymentMethod ?? 'cash',
  paidAmount: '',
})

function NewSalePage() {
  const { data } = usePacaData()
  const source = useSaleForm()
  const { isReady, isLoading, error } = source
  const terms = getBusinessTerms(data.businessProfile)
  const categories = useMemo(() => source.categories.filter((category) => category.availablePieces > 0), [source.categories])
  const savedDraft = useSavedDraft('sale', isSaleDraft)
  const [form, setForm] = useState(() => ({ ...initialSaleForm(data.settings), ...savedDraft?.form }))
  const [settingsApplied, setSettingsApplied] = useState(Boolean(savedDraft))
  const [completedSale, setCompletedSale] = useState(null)
  const [isSaving, setIsSaving] = useState(false)
  const { message: formError, fail, clear: clearError, fieldProps, textFor } = useFieldError({ paused: isSaving })
  const draft = useFormDraft('sale', savedDraft, { form, hasContent: saleHasContent(form), paused: isSaving || Boolean(completedSale) })

  useEffect(() => {
    if (isReady && !isLoading && !settingsApplied) {
      setForm((current) => ({
        ...current,
        items: current.items.map((item, index) => index === 0 && !item.categoryId ? { ...item, categoryId: categories[0]?.id ?? '' } : item),
        paymentStatus: data.settings.defaultPaymentStatus,
        paymentMethod: data.settings.defaultPaymentMethod,
        deliveryCost: data.settings.defaultDeliveryCost,
        deliveryCharge: data.settings.defaultDeliveryCharge,
      }))
      setSettingsApplied(true)
    }
  }, [categories, data.settings, isReady, isLoading, settingsApplied])

  useEffect(() => {
    if (!categories.length) return
    setForm((current) => ({
      ...current,
      items: current.items.map((item) => categories.some((category) => category.id === item.categoryId)
        ? item
        : { ...item, categoryId: categories[0].id, baleInventoryId: '', priceLines: [blankPriceLine()] }),
    }))
  }, [categories])

  const calculatedItems = useMemo(() => form.items.map((item) => {
    const inventory = source.baleInventory.find((row) => row.id === item.baleInventoryId)
    const priceLines = item.priceLines.map((line) => ({ ...line, quantity: Number(line.quantity) || 0, unitPrice: Number(line.unitPrice) || 0 }))
    const totals = summarizePriceLines(priceLines)
    return {
      ...item,
      category: categories.find((category) => category.id === item.categoryId),
      inventory,
      normalizedPriceLines: priceLines,
      quantity: totals.quantity,
      merchandiseTotal: totals.merchandiseTotal,
      merchandiseCost: totals.quantity * (inventory?.estimatedUnitCost ?? 0),
    }
  }), [categories, source.baleInventory, form.items])

  const quantity = calculatedItems.reduce((sum, item) => sum + item.quantity, 0)
  const merchandiseTotal = calculatedItems.reduce((sum, item) => sum + item.merchandiseTotal, 0)
  const merchandiseCost = calculatedItems.reduce((sum, item) => sum + item.merchandiseCost, 0)
  const hasDelivery = form.fulfillmentMethod === 'delivery'
  const deliveryCost = hasDelivery ? Number(form.deliveryCost) || 0 : 0
  const deliveryCharge = hasDelivery ? Number(form.deliveryCharge) || 0 : 0
  const total = merchandiseTotal + deliveryCharge
  const firstPayment = form.paymentStatus === 'paid' ? total : form.paymentStatus === 'pending' ? 0 : Number(form.paidAmount) || 0
  const balance = Math.max(0, total - firstPayment)
  const estimatedProfit = total - merchandiseCost - deliveryCost
  const hasPriceWarning = calculatedItems.some((item) => item.priceLines.some((line) => line.unitPrice > 0 && line.unitPrice < (item.inventory?.recommendedUnitPrice ?? 0)))
  const selectedCustomer = source.customers ? source.customers.find((customer) => customer.id === form.customerId) : form.customerName && { name: form.customerName }
  const customerName = form.customerId === 'new' ? form.newCustomerName.trim() || 'Cliente nuevo' : selectedCustomer?.name || 'Venta de mostrador'

  function update(field, value) {
    setForm((current) => ({ ...current, [field]: value }))
    clearError()
  }

  function updateItem(itemId, field, value) {
    setForm((current) => ({
      ...current,
      items: current.items.map((item) => item.id === itemId ? {
        ...item,
        [field]: value,
        ...(field === 'categoryId' ? { baleInventoryId: '', priceLines: [blankPriceLine()] } : {}),
        ...(field === 'baleInventoryId' ? {
          priceLines: [blankPriceLine(source.baleInventory.find((inventory) => inventory.id === value)?.recommendedUnitPrice || '')],
        } : {}),
      } : item),
    }))
    clearError()
  }

  function updatePriceLine(itemId, lineId, field, value) {
    setForm((current) => ({
      ...current,
      items: current.items.map((item) => item.id === itemId ? {
        ...item,
        priceLines: item.priceLines.map((line) => line.id === lineId ? { ...line, [field]: value } : line),
      } : item),
    }))
    clearError()
  }

  function addItem() {
    setForm((current) => ({ ...current, items: [...current.items, blankItem(categories[0]?.id ?? '')] }))
  }

  function removeItem(itemId) {
    setForm((current) => current.items.length === 1 ? current : { ...current, items: current.items.filter((item) => item.id !== itemId) })
  }

  function addPriceLine(itemId) {
    const inventory = calculatedItems.find((item) => item.id === itemId)?.inventory
    setForm((current) => ({
      ...current,
      items: current.items.map((item) => item.id === itemId ? { ...item, priceLines: [...item.priceLines, blankPriceLine(inventory?.recommendedUnitPrice || '')] } : item),
    }))
  }

  function removePriceLine(itemId, lineId) {
    setForm((current) => ({
      ...current,
      items: current.items.map((item) => item.id === itemId && item.priceLines.length > 1
        ? { ...item, priceLines: item.priceLines.filter((line) => line.id !== lineId) }
        : item),
    }))
  }

  function startNewSale() {
    draft.clear()
    setCompletedSale(null)
    clearError()
    setForm(initialSaleForm(data.settings, categories[0]?.id))
    window.scrollTo(0, 0)
  }

  // Con la API, un envío sin confirmar se repite igual antes de editar nada.
  const isLocked = source.canResend && draft.notice === 'uncertain' && Boolean(draft.getPendingRequest())

  async function handleSubmit(event) {
    event.preventDefault()
    if (isLocked) return send(null, draft.getPendingRequest())
    if (!calculatedItems.length) return fail('Agrega al menos un artículo.')
    const incomplete = calculatedItems.findIndex((item) => !item.category || !item.inventory || item.inventory.isActive === false)
    if (incomplete >= 0) return fail(`Selecciona la categoría y ${terms.purchaseSingularLower} activa de cada artículo.`, `items[${incomplete}].baleInventoryId`)
    const repeated = calculatedItems.findIndex((item, index) => calculatedItems.findIndex((other) => other.baleInventoryId === item.baleInventoryId) !== index)
    if (repeated >= 0) return fail(`No repitas la misma categoría y ${terms.purchaseSingularLower}; agrega sus precios dentro del mismo artículo.`, `items[${repeated}].baleInventoryId`)
    for (const [itemIndex, item] of calculatedItems.entries()) {
      const badLine = item.normalizedPriceLines.findIndex((line) => !Number.isInteger(line.quantity) || line.quantity < 1 || line.unitPrice <= 0)
      if (badLine >= 0) return fail('Cada precio necesita una cantidad entera y un monto mayores que cero.', `items[${itemIndex}].priceLines[${badLine}].${item.normalizedPriceLines[badLine].unitPrice <= 0 ? 'unitPrice' : 'quantity'}`)
      if (item.quantity > item.inventory.availablePieces) return fail(`${item.inventory.baleCode} solo tiene ${item.inventory.availablePieces} ${terms.inventoryUnitPluralLower} disponibles de ${item.category.name}.`, `items[${itemIndex}].priceLines[0].quantity`)
    }
    if (form.customerId === 'new' && !form.newCustomerName.trim()) return fail('Escribe el nombre del cliente nuevo.', 'newCustomer.name')
    if (hasDelivery && form.customerId === 'walk-in') return fail('Elige o crea un cliente para realizar el envío.', 'customerId')
    if (hasDelivery && deliveryCost <= 0) return fail('El costo real del delivery es obligatorio solamente cuando hay envío.', 'deliveryCost')
    if (deliveryCharge < 0) return fail('El cobro de delivery no puede ser negativo.', 'deliveryCharge')
    if (form.paymentStatus !== 'paid' && form.customerId === 'walk-in') return fail('Elige un cliente para dejar un saldo pendiente.', 'customerId')
    if (form.paymentStatus === 'partial' && (!(firstPayment > 0) || firstPayment >= total)) return fail('El primer pago debe ser mayor que cero y menor que el total.', 'paidAmount')

    const order = {
      items: calculatedItems.map((item) => ({ categoryId: item.categoryId, baleInventoryId: item.baleInventoryId, priceLines: item.normalizedPriceLines })),
      customerId: form.customerId,
      newCustomer: { name: form.newCustomerName, phone: form.newCustomerPhone },
      fulfillmentMethod: form.fulfillmentMethod,
      deliveryCost,
      deliveryCharge,
      paymentStatus: form.paymentStatus,
      paymentMethod: form.paymentMethod,
      paidAmount: firstPayment,
    }
    await send(order, source.createRequest(order))
  }

  async function send(order, request) {
    setIsSaving(true)
    clearError()
    draft.markSubmitted(request)
    try {
      // Si la venta falla, el reintento usa el cliente ya creado.
      const sale = await source.submitSale(order, request, (customerId) => setForm((current) => ({ ...current, customerId })))
      draft.clear()
      window.scrollTo(0, 0)
      setCompletedSale(sale ? completedFromSale(sale) : {
        customerName, fulfillmentMethod: form.fulfillmentMethod, items: calculatedItems,
        quantity, total, firstPayment, balance,
        paymentMethod: paymentMethods.find((method) => method.id === form.paymentMethod)?.label,
        estimatedProfit,
      })
    } catch (saveError) {
      draft.markFailed(source.isRejected(saveError))
      fail(saveError.message || 'No fue posible registrar la venta.', saveError.field)
    } finally {
      setIsSaving(false)
    }
  }

  if (completedSale) return <div><PageHeader eyebrow="Salida de inventario" title="Registrar venta" backTo="/ventas" /><div className="page-content py-6"><SaleConfirmation sale={completedSale} terms={terms} onAgain={startNewSale} /></div></div>
  const hasInventory = categories.length > 0

  return <div>
    <PageHeader eyebrow="Salida de inventario" title="Registrar venta" description="Agrega todos los artículos del pedido, su forma de entrega y el primer pago." backTo="/ventas" />
    <div className="page-content py-6 md:py-8">
      <DraftNotice notice={draft.notice} listPath="/ventas" listLabel="Ver pedidos" onDiscard={startNewSale} onResend={isLocked ? () => send(null, draft.getPendingRequest()) : undefined} disabled={isSaving} />
      {!isReady ? <LoadNotice error={error} onRetry={source.refetch} label="Cargando inventario…" /> : !isLoading && !error && !hasInventory && !isLocked ? <EmptyState icon={PackageX} title="No hay inventario disponible para vender" description={`Registra primero ${terms.purchaseSingularLower} con inventario.`} action={{ to: '/pacas/nueva', label: `Registrar ${terms.purchaseSingularLower}` }} /> :
      <form className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(19rem,0.65fr)] lg:gap-8" onSubmit={handleSubmit} onKeyDown={closeKeyboardOnEnter}>
        <div inert={isLocked || isSaving} className={`space-y-5 ${isLocked ? 'opacity-60' : ''}`}>
          <section className="rounded-3xl bg-white p-5 shadow-soft ring-1 ring-slate-100 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3"><div className="flex items-start gap-3"><span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-700"><ShoppingBag size={21} /></span><div><h2 className="text-lg font-extrabold text-slate-900">Artículos del pedido</h2><p className="mt-1 text-sm text-slate-500">Cada artículo conserva su categoría, compra de origen, cantidad y precio.</p></div></div><button type="button" onClick={addItem} className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-brand-900 px-4 text-sm font-extrabold text-white"><Plus size={16} />Agregar artículo</button></div>
            <div className="mt-5 space-y-4">{calculatedItems.map((item, itemIndex) => {
              const baleOptions = source.baleInventory.filter((inventory) => inventory.isActive !== false && inventory.categoryId === item.categoryId && inventory.availablePieces > 0)
              return <article key={item.id} className="rounded-2xl border border-slate-200 p-4">
                <div className="flex items-center justify-between gap-3"><h3 className="font-extrabold text-slate-900">Artículo {itemIndex + 1}</h3>{form.items.length > 1 && <button type="button" onClick={() => removeItem(item.id)} className="grid size-11 place-items-center rounded-lg text-coral-600" aria-label={`Quitar artículo ${itemIndex + 1}`}><Trash2 size={18} /></button>}</div>
                <div className="mt-3 grid gap-3 sm:grid-cols-2"><Field label="Categoría"><select value={item.categoryId} onChange={(event) => updateItem(item.id, 'categoryId', event.target.value)} className="sale-input">{categories.map((category) => <option key={category.id} value={category.id}>{category.name} · {category.availablePieces} disponibles</option>)}</select></Field><Field label={`${terms.purchaseSingular} de origen`} error={textFor(`items[${itemIndex}].baleInventoryId`)}><select {...fieldProps(`items[${itemIndex}].baleInventoryId`)} required value={item.baleInventoryId} onChange={(event) => updateItem(item.id, 'baleInventoryId', event.target.value)} className="sale-input"><option value="">Selecciona {terms.purchaseSingularLower}</option>{baleOptions.map((inventory) => <option key={inventory.id} value={inventory.id}>{inventory.baleCode} · {inventory.availablePieces} disponibles · sugerido {formatCurrency(inventory.recommendedUnitPrice)}</option>)}</select></Field></div>
                {item.inventory && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-brand-50 p-3 text-xs text-brand-800"><span>Costo {formatCurrency(item.inventory.estimatedUnitCost)} · sugerido <b>{formatCurrency(item.inventory.recommendedUnitPrice)}</b></span><button type="button" onClick={() => setForm((current) => ({ ...current, items: current.items.map((row) => row.id === item.id ? { ...row, priceLines: row.priceLines.map((line) => ({ ...line, unitPrice: item.inventory.recommendedUnitPrice })) } : row) }))} className="min-h-11 text-sm font-extrabold underline">Aplicar a este artículo</button></div>}
                <div className="mt-4 flex items-center justify-between gap-3"><p className="text-xs font-bold text-slate-500">Cantidades con el mismo precio</p><button type="button" onClick={() => addPriceLine(item.id)} className="inline-flex min-h-11 shrink-0 items-center gap-1 px-2 text-sm font-extrabold text-brand-800"><Plus size={15} />Otro precio</button></div>
                <div className="mt-2 space-y-2">{item.priceLines.map((line, lineIndex) => {
                  const belowCost = item.inventory && line.unitPrice > 0 && line.unitPrice < item.inventory.estimatedUnitCost
                  const belowRecommended = item.inventory && line.unitPrice >= item.inventory.estimatedUnitCost && line.unitPrice < item.inventory.recommendedUnitPrice
                  const warning = data.settings.warnBelowRecommended && (belowCost || belowRecommended)
                  return <div key={line.id} className={`rounded-xl border p-3 ${warning ? belowCost ? 'border-red-200 bg-red-50/40' : 'border-amber-200 bg-amber-50/40' : 'border-slate-100 bg-slate-50/50'}`}><div className="grid grid-cols-[0.7fr_1fr] items-end gap-2 sm:grid-cols-[0.55fr_1fr_0.75fr_auto]"><Field label={`Cantidad ${lineIndex + 1}`}><input {...fieldProps(`items[${itemIndex}].priceLines[${lineIndex}].quantity`)} type="number" inputMode="numeric" enterKeyHint="done" min="1" value={line.quantity} onChange={(event) => updatePriceLine(item.id, line.id, 'quantity', event.target.value)} className="sale-input" /></Field><MoneyField inputProps={fieldProps(`items[${itemIndex}].priceLines[${lineIndex}].unitPrice`)} label={`Precio por ${terms.inventoryUnitSingularLower}`} value={line.unitPrice} min="1" onChange={(value) => updatePriceLine(item.id, line.id, 'unitPrice', value)} /><div className="rounded-xl bg-white p-3 text-right"><p className="text-[0.65rem] text-slate-500">Subtotal</p><b className="text-sm">{formatCurrency(line.quantity * line.unitPrice)}</b></div>{item.priceLines.length > 1 && <button type="button" onClick={() => removePriceLine(item.id, line.id)} className="grid size-11 place-items-center justify-self-end rounded-lg text-coral-600" aria-label="Quitar precio"><Trash2 size={17} /></button>}</div><FieldError>{textFor(`items[${itemIndex}].priceLines[${lineIndex}].quantity`) || textFor(`items[${itemIndex}].priceLines[${lineIndex}].unitPrice`)}</FieldError>{warning && <p className={`mt-2 flex items-center gap-1 text-xs font-bold ${belowCost ? 'text-red-700' : 'text-amber-800'}`}><AlertTriangle size={14} />{belowCost ? 'Este precio está debajo del costo.' : 'Este precio está debajo del recomendado.'}</p>}</div>
                })}</div>
              </article>
            })}</div>
          </section>

          <FormSection icon={Users} title="Cliente" description="También puedes asociar un cliente que retirará su compra en el punto de venta.">{!source.customers ? <><CustomerPicker customerId={form.customerId} customerName={form.customerName} onSelect={(selection) => { setForm((current) => ({ ...current, ...selection })); clearError() }} fieldProps={fieldProps('customerId')} /><FieldError>{textFor('customerId')}</FieldError></> : <Field label="Cliente" error={textFor('customerId')}><select {...fieldProps('customerId')} value={form.customerId} onChange={(event) => update('customerId', event.target.value)} className="sale-input"><option value="walk-in">Venta de mostrador</option><option value="new">+ Crear cliente nuevo</option>{source.customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></Field>}{form.customerId === 'new' && <div className="mt-4 grid gap-4 sm:grid-cols-2"><Field label="Nombre completo" error={textFor('newCustomer.name')}><input {...fieldProps('newCustomer.name')} value={form.newCustomerName} onChange={(event) => update('newCustomerName', event.target.value)} className="sale-input" /></Field><Field label="Teléfono" error={textFor('newCustomer.phone')}><input {...fieldProps('newCustomer.phone')} type="tel" value={form.newCustomerPhone} onChange={(event) => update('newCustomerPhone', event.target.value)} className="sale-input" /></Field></div>}</FormSection>

          <FormSection icon={hasDelivery ? Truck : Store} title="Forma de entrega" description="El delivery solo se solicita cuando realmente habrá un envío."><div className="grid grid-cols-2 gap-2"><ChoiceButton selected={!hasDelivery} onClick={() => update('fulfillmentMethod', 'pickup')} icon={Store} label="Retiro en punto de venta" /><ChoiceButton selected={hasDelivery} onClick={() => update('fulfillmentMethod', 'delivery')} icon={Truck} label="Enviar al cliente" /></div>{hasDelivery && <div className="mt-4 grid gap-4 sm:grid-cols-2"><MoneyField inputProps={fieldProps('deliveryCost')} error={textFor('deliveryCost')} label="Costo real del delivery" min="1" value={form.deliveryCost} onChange={(value) => update('deliveryCost', value)} required /><MoneyField inputProps={fieldProps('deliveryCharge')} error={textFor('deliveryCharge')} label="Cobro de delivery al cliente" value={form.deliveryCharge} onChange={(value) => update('deliveryCharge', value)} /></div>}</FormSection>

          <FormSection icon={CreditCard} title="Primer pago" description="Puede quedar pendiente, pagarse una parte o completarse de una vez."><Field label="Estado"><select value={form.paymentStatus} onChange={(event) => update('paymentStatus', event.target.value)} className="sale-input"><option value="paid">Pago completo</option><option value="partial">Primer pago parcial</option><option value="pending">Sin pago inicial</option></select></Field>{form.paymentStatus !== 'pending' && <><fieldset className="mt-4"><legend className="mb-2 text-sm font-bold text-slate-700">Método</legend><div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{paymentMethods.map((method) => <button key={method.id} type="button" aria-pressed={form.paymentMethod === method.id} onClick={() => update('paymentMethod', method.id)} className={`min-h-11 rounded-xl border px-3 text-sm font-bold ${form.paymentMethod === method.id ? 'border-brand-700 bg-brand-50 text-brand-800' : 'border-slate-200 text-slate-600'}`}>{method.label}</button>)}</div></fieldset>{form.paymentStatus === 'partial' && <div className="mt-4"><MoneyField inputProps={fieldProps('paidAmount')} error={textFor('paidAmount')} label="Monto del primer pago" min="1" value={form.paidAmount} onChange={(value) => update('paidAmount', value)} required /></div>}</>}</FormSection>
        </div>

        <aside className="rounded-3xl bg-brand-950 p-5 text-white shadow-lg shadow-brand-950/15 lg:sticky lg:top-8 sm:p-6"><h2 className="flex items-center gap-2 font-extrabold"><PackageCheck size={20} />Resumen financiero</h2><dl className="mt-5 space-y-3 border-y border-white/10 py-5 text-sm"><SummaryRow label="Artículos" value={calculatedItems.length} /><SummaryRow label={terms.inventoryUnitPlural} value={quantity} /><SummaryRow label="Total de productos" value={formatCurrency(merchandiseTotal)} /><SummaryRow label="Entrega" value={hasDelivery ? 'Envío' : 'Retiro en punto de venta'} /><SummaryRow label="Cobro delivery" value={formatCurrency(deliveryCharge)} /><SummaryRow label="Total a cobrar" value={formatCurrency(total)} /><SummaryRow label="Primer pago" value={formatCurrency(firstPayment)} /><SummaryRow label="Saldo" value={formatCurrency(balance)} /><SummaryRow label="Costo de productos" value={formatCurrency(merchandiseCost)} /><SummaryRow label="Costo delivery" value={formatCurrency(deliveryCost)} /></dl><p className="mt-5 text-xs font-bold uppercase tracking-wider text-brand-200">Ganancia estimada en córdobas</p><p className={`mt-1 text-3xl font-extrabold ${estimatedProfit < 0 ? 'text-coral-200' : 'text-white'}`}>{formatCurrency(estimatedProfit)}</p>{data.settings.warnBelowRecommended && hasPriceWarning && <p className="mt-3 text-xs font-semibold text-amber-100">Revisa los precios marcados antes de registrar.</p>}{formError && <p role="alert" className="mt-4 hidden rounded-xl bg-coral-500/15 p-3 text-sm font-semibold text-coral-100 lg:block">{formError}</p>}<button type="submit" disabled={isSaving || isLoading} className="mt-6 hidden lg:flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-white px-5 text-sm font-extrabold text-brand-950 disabled:opacity-50"><PackageCheck size={19} />{isSaving ? 'Guardando…' : isLocked ? 'Comprobar envío' : 'Registrar pedido'}</button></aside>

        {/* En el teléfono el total y el botón están siempre a la vista. */}
        <div className="capture-bar fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white px-4 pt-3 shadow-nav lg:hidden">
          {formError && <p role="alert" className="mb-3 rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700">{formError}</p>}
          <div className="flex items-center justify-between gap-3">
            <p className="min-w-0 text-xs font-semibold text-slate-600">Total · {quantity} {inventoryQuantityLabel(quantity, terms)}<b className="block truncate text-xl font-extrabold text-slate-900">{formatCurrency(total)}</b></p>
            <button type="submit" disabled={isSaving || isLoading} className="flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-brand-900 px-5 text-sm font-extrabold text-white disabled:opacity-50">{isSaving ? 'Guardando…' : isLocked ? 'Comprobar envío' : 'Registrar pedido'}</button>
          </div>
        </div>
      </form>}
    </div>
  </div>
}

// Resumen con lo que guardó el servidor, no con lo escrito en el formulario.
function completedFromSale(sale) {
  return {
    customerName: sale.customerName,
    fulfillmentMethod: sale.fulfillmentMethod,
    items: sale.items.map((item) => ({ id: item.id, category: { name: item.categoryName }, inventory: { baleCode: item.baleCode }, priceLines: [item] })),
    quantity: sale.pieces,
    total: sale.total,
    firstPayment: sale.firstPaymentAmount,
    balance: sale.balance,
    paymentMethod: paymentMethods.find((method) => method.id === sale.firstPaymentMethod)?.label,
    estimatedProfit: sale.estimatedProfit,
  }
}

function ChoiceButton({ selected, onClick, icon: Icon, label }) { return <button type="button" aria-pressed={selected} onClick={onClick} className={`flex min-h-12 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-extrabold ${selected ? 'border-brand-700 bg-brand-50 text-brand-900' : 'border-slate-200 text-slate-600'}`}><Icon size={18} />{label}</button> }
function FormSection({ icon: Icon, title, description, children }) { return <section className="rounded-3xl bg-white p-5 shadow-soft ring-1 ring-slate-100 sm:p-6"><div className="mb-5 flex items-start gap-3"><span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-700"><Icon size={21} /></span><div><h2 className="text-lg font-extrabold text-slate-900">{title}</h2><p className="mt-1 text-sm text-slate-500">{description}</p></div></div>{children}</section> }
function FieldError({ children }) { return children ? <span className="mt-2 block text-sm font-semibold text-red-700">{children}</span> : null }
function Field({ label, error, children }) { return <div><label className="block text-sm font-bold text-slate-700"><span className="mb-2 block">{label}</span>{children}</label><FieldError>{error}</FieldError></div> }
function MoneyField({ label, error, inputProps, min = 0, value, onChange, required = false }) { return <Field label={label} error={error}><div className="relative"><span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-4 text-sm font-bold text-slate-400">C$</span><input {...inputProps} type="number" inputMode="decimal" enterKeyHint="done" min={min} step="0.01" required={required} value={value} onChange={(event) => onChange(event.target.value)} className="sale-input sale-input--currency" /></div></Field> }
function SummaryRow({ label, value }) { return <div className="flex justify-between gap-4"><dt className="text-brand-200">{label}</dt><dd className="text-right font-bold">{value}</dd></div> }

function SaleConfirmation({ sale, onAgain, terms }) {
  return <section className="mx-auto max-w-3xl rounded-3xl bg-white p-6 text-center shadow-soft"><span className="mx-auto grid size-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-700"><CircleCheck size={28} /></span><h2 className="mt-4 text-2xl font-extrabold">Pedido registrado</h2><p className="mt-2 text-slate-600">{sale.customerName} · {sale.quantity} {inventoryQuantityLabel(sale.quantity, terms)} · {sale.fulfillmentMethod === 'delivery' ? 'Envío' : 'Retiro en punto de venta'}</p><div className="mx-auto mt-4 max-w-xl space-y-3 rounded-2xl bg-slate-50 p-4 text-left">{sale.items.map((item, index) => <div key={item.id}><p className="text-sm font-extrabold text-slate-900">{index + 1}. {item.category?.name} · {item.inventory?.baleCode}</p>{item.priceLines.map((line) => <p key={line.id} className="mt-1 flex justify-between text-sm text-slate-600"><span>{line.quantity} × {formatCurrency(line.unitPrice)}</span><b>{formatCurrency(line.quantity * line.unitPrice)}</b></p>)}</div>)}</div><dl className="mx-auto mt-5 grid max-w-xl gap-2 text-left sm:grid-cols-2"><ConfirmationRow label="Total" value={formatCurrency(sale.total)} /><ConfirmationRow label="Primer pago" value={`${formatCurrency(sale.firstPayment)}${sale.firstPayment ? ` · ${sale.paymentMethod}` : ''}`} /><ConfirmationRow label="Saldo" value={formatCurrency(sale.balance)} /><ConfirmationRow label="Ganancia estimada" value={formatCurrency(sale.estimatedProfit)} /></dl><div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row"><button type="button" onClick={onAgain} className="min-h-12 rounded-xl bg-brand-950 px-5 text-sm font-extrabold text-white">Registrar otro</button><Link to="/ventas" className="inline-flex min-h-12 items-center justify-center rounded-xl border px-5 text-sm font-extrabold text-brand-800">Ver ventas</Link></div></section>
}
function ConfirmationRow({ label, value }) { return <div className="rounded-2xl bg-slate-50 p-4"><dt className="text-xs text-slate-500">{label}</dt><dd className="mt-1 font-extrabold text-slate-900">{value}</dd></div> }

export default NewSalePage
