import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ChevronDown, CircleCheck, LoaderCircle, Minus, PackageX, Plus, Store, Trash2, Truck } from 'lucide-react'
import { Link } from 'react-router-dom'
import EmptyState from '../components/common/EmptyState'
import PageHeader from '../components/common/PageHeader'
import { formatCurrency } from '../utils/currency'
import { usePacaData } from '../context/PacaDataContext'
import { getBusinessTerms, inventoryQuantityLabel } from '../utils/businessProfile'
import { summarizePriceLines } from '../utils/pricing'
import { pickOldestInventory } from '../utils/baleFinancials'

export const paymentMethods = [
  { id: 'cash', label: 'Efectivo' },
  { id: 'transfer', label: 'Transferencia' },
  { id: 'card', label: 'Tarjeta' },
  { id: 'other', label: 'Otro' },
]

const paymentStatuses = [
  { id: 'paid', label: 'Pagó todo' },
  { id: 'partial', label: 'Abonó una parte' },
  { id: 'pending', label: 'Quedó debiendo' },
]

const blankPriceLine = (unitPrice = '') => ({ id: crypto.randomUUID(), quantity: 1, unitPrice })
const blankItem = (categoryId = '', baleInventoryId = '', unitPrice = '') => ({ id: crypto.randomUUID(), categoryId, baleInventoryId, priceLines: [blankPriceLine(unitPrice)] })
const initialSaleForm = (settings = {}) => ({
  items: [blankItem()],
  customerId: 'walk-in',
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
  const { data, registerSale, createCustomer, isLoading, error } = usePacaData()
  const terms = getBusinessTerms(data.businessProfile)
  const categories = useMemo(() => data.categories.filter((category) => category.availablePieces > 0), [data.categories])
  const [form, setForm] = useState(() => initialSaleForm(data.settings))
  const [settingsApplied, setSettingsApplied] = useState(false)
  const [formError, setFormError] = useState('')
  const [completedSale, setCompletedSale] = useState(null)
  const [isSaving, setIsSaving] = useState(false)

  // Al elegir categoría se propone la compra más antigua con existencias y su precio sugerido.
  const itemForCategory = useCallback((categoryId, base = {}) => {
    const inventory = pickOldestInventory(data.baleInventory, data.bales, categoryId)
    return { ...base, categoryId, baleInventoryId: inventory?.id ?? '', priceLines: [blankPriceLine(inventory?.recommendedUnitPrice || '')] }
  }, [data.baleInventory, data.bales])

  useEffect(() => {
    if (!isLoading && !settingsApplied) {
      setForm((current) => ({
        ...current,
        items: current.items.map((item, index) => index === 0 && !item.categoryId && categories[0] ? itemForCategory(categories[0].id, item) : item),
        paymentStatus: data.settings.defaultPaymentStatus,
        paymentMethod: data.settings.defaultPaymentMethod,
        deliveryCost: data.settings.defaultDeliveryCost,
        deliveryCharge: data.settings.defaultDeliveryCharge,
      }))
      setSettingsApplied(true)
    }
  }, [categories, data.settings, isLoading, itemForCategory, settingsApplied])

  useEffect(() => {
    if (!categories.length) return
    setForm((current) => ({
      ...current,
      items: current.items.map((item) => categories.some((category) => category.id === item.categoryId)
        ? item
        : itemForCategory(categories[0].id, item)),
    }))
  }, [categories, itemForCategory])

  const calculatedItems = useMemo(() => form.items.map((item) => {
    const inventory = data.baleInventory.find((row) => row.id === item.baleInventoryId)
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
  }), [categories, data.baleInventory, form.items])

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
  const selectedCustomer = data.customers.find((customer) => customer.id === form.customerId)
  const customerName = form.customerId === 'new' ? form.newCustomerName.trim() || 'Cliente nuevo' : selectedCustomer?.name ?? 'Venta de mostrador'

  function update(field, value) {
    setForm((current) => ({ ...current, [field]: value }))
    setFormError('')
  }

  function updateItem(itemId, field, value) {
    setForm((current) => ({
      ...current,
      items: current.items.map((item) => {
        if (item.id !== itemId) return item
        if (field === 'categoryId') return itemForCategory(value, item)
        return {
          ...item,
          [field]: value,
          ...(field === 'baleInventoryId' ? {
            priceLines: [blankPriceLine(data.baleInventory.find((inventory) => inventory.id === value)?.recommendedUnitPrice || '')],
          } : {}),
        }
      }),
    }))
    setFormError('')
  }

  function updatePriceLine(itemId, lineId, field, value) {
    setForm((current) => ({
      ...current,
      items: current.items.map((item) => item.id === itemId ? {
        ...item,
        priceLines: item.priceLines.map((line) => line.id === lineId ? { ...line, [field]: value } : line),
      } : item),
    }))
    setFormError('')
  }

  function stepQuantity(itemId, line, delta) {
    updatePriceLine(itemId, line.id, 'quantity', Math.max(1, (Number(line.quantity) || 0) + delta))
  }

  function addItem() {
    setForm((current) => ({ ...current, items: [...current.items, itemForCategory(categories[0]?.id ?? '', { id: crypto.randomUUID() })] }))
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

  async function handleSubmit(event) {
    event.preventDefault()
    if (!calculatedItems.length) return setFormError('Agrega al menos un artículo.')
    if (calculatedItems.some((item) => !item.category || !item.inventory || item.inventory.isActive === false)) return setFormError(`Selecciona la categoría y ${terms.purchaseSingularLower} activa de cada artículo.`)
    if (new Set(calculatedItems.map((item) => item.baleInventoryId)).size !== calculatedItems.length) return setFormError(`No repitas la misma categoría y ${terms.purchaseSingularLower}; agrega sus precios dentro del mismo artículo.`)
    for (const item of calculatedItems) {
      if (item.normalizedPriceLines.some((line) => !Number.isInteger(line.quantity) || line.quantity < 1 || line.unitPrice <= 0)) return setFormError('Cada precio necesita una cantidad entera y un monto mayores que cero.')
      if (item.quantity > item.inventory.availablePieces) return setFormError(`${item.inventory.baleCode} solo tiene ${item.inventory.availablePieces} ${terms.inventoryUnitPluralLower} disponibles de ${item.category.name}.`)
    }
    if (form.customerId === 'new' && !form.newCustomerName.trim()) return setFormError('Escribe el nombre del cliente nuevo.')
    if (hasDelivery && form.customerId === 'walk-in') return setFormError('Elige o crea un cliente para realizar el envío.')
    if (hasDelivery && deliveryCost <= 0) return setFormError('El costo real del delivery es obligatorio solamente cuando hay envío.')
    if (deliveryCharge < 0) return setFormError('El cobro de delivery no puede ser negativo.')
    if (form.paymentStatus !== 'paid' && form.customerId === 'walk-in') return setFormError('Elige un cliente para dejar un saldo pendiente.')
    if (form.paymentStatus === 'partial' && (!(firstPayment > 0) || firstPayment >= total)) return setFormError('El primer pago debe ser mayor que cero y menor que el total.')

    setIsSaving(true)
    try {
      let customerId = form.customerId
      if (customerId === 'new') {
        const customer = await createCustomer({ name: form.newCustomerName, phone: form.newCustomerPhone, isPriority: false })
        customerId = customer.id
      }
      await registerSale({
        items: calculatedItems.map((item) => ({ categoryId: item.categoryId, baleInventoryId: item.baleInventoryId, priceLines: item.normalizedPriceLines })),
        customerId,
        fulfillmentMethod: form.fulfillmentMethod,
        deliveryCost,
        deliveryCharge,
        paymentStatus: form.paymentStatus,
        paymentMethod: form.paymentMethod,
        paidAmount: firstPayment,
      })
      setCompletedSale({
        customerName, fulfillmentMethod: form.fulfillmentMethod, items: calculatedItems,
        quantity, total, firstPayment, balance,
        paymentMethod: paymentMethods.find((method) => method.id === form.paymentMethod)?.label,
        estimatedProfit,
      })
    } catch (saveError) {
      setFormError(saveError.message || 'No fue posible registrar la venta.')
    } finally {
      setIsSaving(false)
    }
  }

  if (completedSale) {
    return (
      <div className="min-h-full bg-cs-canvas text-cs-ink">
        <PageHeader title="Nueva venta" backTo="/ventas" />
        <div className="page-content py-4"><SaleConfirmation sale={completedSale} terms={terms} onAgain={() => { setCompletedSale(null); setForm(initialSaleForm(data.settings)); setSettingsApplied(false) }} /></div>
      </div>
    )
  }
  const hasInventory = categories.length > 0

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Nueva venta" backTo="/ventas" />
      <div className="page-content pb-[calc(6.5rem+env(safe-area-inset-bottom))] pt-3 lg:pb-8">
        {!isLoading && !error && !hasInventory ? <EmptyState icon={PackageX} title="No hay inventario disponible para vender" description={`Registra primero ${terms.purchaseSingularLower} con inventario.`} action={{ to: '/pacas/nueva', label: `Registrar ${terms.purchaseSingularLower}` }} /> : (
          <form className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,22rem)] lg:gap-6" onSubmit={handleSubmit}>
            <div className="min-w-0 space-y-4">
              <Card title="¿Qué vendiste?" action={<button type="button" onClick={addItem} className="summary-card inline-flex min-h-11 items-center gap-1.5 rounded-2xl bg-cs-accent-soft px-3.5 text-[13px] font-bold text-cs-on-accent-soft hover:bg-[#c8ebe9]"><Plus aria-hidden="true" size={16} strokeWidth={2.6} />Otro artículo</button>}>
                <div className="space-y-3">
                  {calculatedItems.map((item, itemIndex) => {
                    const baleOptions = data.baleInventory.filter((inventory) => inventory.isActive !== false && inventory.categoryId === item.categoryId && inventory.availablePieces > 0)
                    return (
                      <article key={item.id} className={`space-y-3 ${calculatedItems.length > 1 ? 'rounded-3xl bg-cs-sunken/60 p-3 sm:p-4' : ''}`}>
                        {calculatedItems.length > 1 && <div className="flex items-center justify-between gap-3"><h3 className="text-sm font-extrabold">Artículo {itemIndex + 1}</h3><button type="button" onClick={() => removeItem(item.id)} className="summary-card grid size-11 place-items-center rounded-full text-cs-danger hover:bg-cs-danger-soft" aria-label={`Quitar artículo ${itemIndex + 1}`}><Trash2 aria-hidden="true" size={18} /></button></div>}
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Field label="Categoría"><select value={item.categoryId} onChange={(event) => updateItem(item.id, 'categoryId', event.target.value)} className="auth-input">{categories.map((category) => <option key={category.id} value={category.id}>{category.name} · {category.availablePieces} disponibles</option>)}</select></Field>
                          <Field label={`${terms.purchaseSingular} de origen`}><select required value={item.baleInventoryId} onChange={(event) => updateItem(item.id, 'baleInventoryId', event.target.value)} className="auth-input"><option value="">Selecciona {terms.purchaseSingularLower}</option>{baleOptions.map((inventory) => <option key={inventory.id} value={inventory.id}>{inventory.baleCode} · {inventory.availablePieces} disponibles</option>)}</select></Field>
                        </div>
                        {item.inventory && (
                          <p className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13px] text-cs-muted">
                            <span>Sugerido <b className="text-cs-ink">{formatCurrency(item.inventory.recommendedUnitPrice)}</b> · costo {formatCurrency(item.inventory.estimatedUnitCost)}</span>
                            <button type="button" onClick={() => setForm((current) => ({ ...current, items: current.items.map((row) => row.id === item.id ? { ...row, priceLines: row.priceLines.map((line) => ({ ...line, unitPrice: item.inventory.recommendedUnitPrice })) } : row) }))} className="summary-card min-h-11 rounded-xl px-1 font-bold text-cs-accent">Usar precio sugerido</button>
                          </p>
                        )}
                        <div className="space-y-2">
                          {item.priceLines.map((line, lineIndex) => {
                            const belowCost = item.inventory && line.unitPrice > 0 && line.unitPrice < item.inventory.estimatedUnitCost
                            const belowRecommended = item.inventory && line.unitPrice >= item.inventory.estimatedUnitCost && line.unitPrice < item.inventory.recommendedUnitPrice
                            const warning = data.settings.warnBelowRecommended && (belowCost || belowRecommended)
                            return (
                              <div key={line.id} className={`rounded-2xl p-3 ${warning ? belowCost ? 'bg-cs-danger-soft' : 'bg-amber-50' : 'bg-cs-sunken'}`}>
                                <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
                                  {/* La etiqueta apunta al campo por id: los botones − y + quedan fuera de ella. */}
                                  <div>
                                    <label htmlFor={`quantity-${line.id}`} className="block text-[13px] font-semibold text-cs-muted">Cantidad {lineIndex + 1}</label>
                                    <div className="mt-1.5 flex h-[3.25rem] items-center rounded-2xl bg-cs-surface ring-1 ring-cs-line-strong focus-within:ring-2 focus-within:ring-cs-focus">
                                      <button type="button" onClick={() => stepQuantity(item.id, line, -1)} aria-label={`Restar uno a cantidad ${lineIndex + 1}`} className="summary-card grid h-full w-10 shrink-0 place-items-center rounded-l-2xl text-cs-ink"><Minus aria-hidden="true" size={16} /></button>
                                      <input id={`quantity-${line.id}`} type="number" min="1" inputMode="numeric" value={line.quantity} onChange={(event) => updatePriceLine(item.id, line.id, 'quantity', event.target.value)} className="w-full min-w-0 bg-transparent text-center text-[17px] font-extrabold text-cs-ink outline-none" />
                                      <button type="button" onClick={() => stepQuantity(item.id, line, 1)} aria-label={`Sumar uno a cantidad ${lineIndex + 1}`} className="summary-card grid h-full w-10 shrink-0 place-items-center rounded-r-2xl text-cs-ink"><Plus aria-hidden="true" size={16} /></button>
                                    </div>
                                  </div>
                                  <MoneyField label={`Precio por ${terms.inventoryUnitSingularLower}`} value={line.unitPrice} min="1" onChange={(value) => updatePriceLine(item.id, line.id, 'unitPrice', value)} />
                                  {item.priceLines.length > 1 ? <button type="button" onClick={() => removePriceLine(item.id, line.id)} className="summary-card mb-1 grid size-11 place-items-center rounded-full text-cs-danger hover:bg-cs-danger-soft" aria-label="Quitar precio"><Trash2 aria-hidden="true" size={17} /></button> : <span />}
                                </div>
                                <div className="mt-2 flex items-center justify-between gap-3 text-[13px]">
                                  {warning ? <span className={`flex items-center gap-1 font-bold ${belowCost ? 'text-cs-danger' : 'text-amber-800'}`}><AlertTriangle aria-hidden="true" size={14} />{belowCost ? 'Debajo del costo' : 'Debajo del sugerido'}</span> : <span />}
                                  <span className="text-cs-muted">Subtotal <b className="text-cs-ink tabular-nums">{formatCurrency(line.quantity * line.unitPrice)}</b></span>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                        <button type="button" onClick={() => addPriceLine(item.id)} className="summary-card inline-flex min-h-11 items-center gap-1 rounded-xl px-1 text-[13px] font-bold text-cs-accent"><Plus aria-hidden="true" size={15} />Vendí algunas a otro precio</button>
                      </article>
                    )
                  })}
                </div>
              </Card>

              <Card title="Cliente">
                <label htmlFor="sale-customer" className="sr-only">Cliente</label><select id="sale-customer" value={form.customerId} onChange={(event) => update('customerId', event.target.value)} className="auth-input"><option value="walk-in">Venta de mostrador</option><option value="new">+ Crear cliente nuevo</option>{data.customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select>
                {form.customerId === 'new' && <div className="mt-3 grid gap-3 sm:grid-cols-2"><Field label="Nombre completo"><input value={form.newCustomerName} onChange={(event) => update('newCustomerName', event.target.value)} className="auth-input" /></Field><Field label="Teléfono"><input type="tel" value={form.newCustomerPhone} onChange={(event) => update('newCustomerPhone', event.target.value)} className="auth-input" /></Field></div>}
              </Card>

              <Card title="¿Cómo pagó?">
                <Segmented label="Estado del pago" options={paymentStatuses} value={form.paymentStatus} onChange={(value) => update('paymentStatus', value)} />
                {form.paymentStatus !== 'pending' && (
                  <fieldset className="mt-4">
                    <legend className="mb-2 text-[13px] font-semibold text-cs-muted">Método</legend>
                    <div className="flex flex-wrap gap-2">{paymentMethods.map((method) => <button key={method.id} type="button" aria-pressed={form.paymentMethod === method.id} onClick={() => update('paymentMethod', method.id)} className={`summary-card min-h-11 rounded-full px-4 text-sm font-bold ${form.paymentMethod === method.id ? 'bg-cs-accent-soft text-cs-on-accent-soft ring-2 ring-cs-accent' : 'bg-cs-surface text-cs-ink ring-1 ring-cs-line-strong'}`}>{method.label}</button>)}</div>
                  </fieldset>
                )}
                {form.paymentStatus === 'partial' && <div className="mt-4"><MoneyField label="¿Cuánto abonó?" min="1" value={form.paidAmount} onChange={(value) => update('paidAmount', value)} required /></div>}
                {form.paymentStatus !== 'paid' && form.customerId === 'walk-in' && <p className="mt-3 text-[13px] font-semibold text-amber-800">Elige un cliente para dejarle saldo pendiente.</p>}
              </Card>

              <Card title="Entrega">
                <Segmented label="Forma de entrega" options={[{ id: 'pickup', label: 'Retira en tienda', icon: Store }, { id: 'delivery', label: 'Envío', icon: Truck }]} value={form.fulfillmentMethod} onChange={(value) => update('fulfillmentMethod', value)} />
                {hasDelivery && <div className="mt-4 grid gap-3 sm:grid-cols-2"><MoneyField label="Costo real del delivery" min="1" value={form.deliveryCost} onChange={(value) => update('deliveryCost', value)} required /><MoneyField label="Cobro de delivery al cliente" value={form.deliveryCharge} onChange={(value) => update('deliveryCharge', value)} /></div>}
              </Card>
            </div>

            <aside className="rounded-3xl bg-cs-surface p-5 shadow-cs-card lg:sticky lg:top-6">
              <h2 className="text-[17px] font-bold">Resumen</h2>
              <div className="mt-3 rounded-2xl bg-cs-panel p-4 text-white">
                <p className="text-xs font-bold uppercase tracking-[0.06em] text-cs-on-panel-muted">Total</p>
                <p className="mt-1 text-[2rem] font-extrabold leading-9 tabular-nums">{formatCurrency(total)}</p>
                <p className="mt-1 text-[13px] text-cs-on-panel-muted">{quantity} {inventoryQuantityLabel(quantity, terms)} · {customerName}</p>
              </div>
              <dl className="mt-3 space-y-2 text-[15px]">
                <Row label="Paga ahora" value={formatCurrency(firstPayment)} />
                <Row label="Queda debiendo" value={formatCurrency(balance)} strong={balance > 0} />
                <Row label="Ganancia estimada" value={`${estimatedProfit < 0 ? '−' : ''}${formatCurrency(Math.abs(estimatedProfit))}`} danger={estimatedProfit < 0} />
              </dl>
              <details className="group mt-2">
                <summary className="summary-card flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-xl text-[13px] font-bold text-cs-accent"><ChevronDown aria-hidden="true" className="transition group-open:rotate-180" size={16} />Ver desglose</summary>
                <dl className="space-y-1.5 pb-1 text-[13px] text-cs-muted">
                  <Row label="Artículos" value={calculatedItems.length} small />
                  <Row label="Productos" value={formatCurrency(merchandiseTotal)} small />
                  <Row label="Cobro de delivery" value={formatCurrency(deliveryCharge)} small />
                  <Row label="Costo de productos" value={formatCurrency(merchandiseCost)} small />
                  <Row label="Costo de delivery" value={formatCurrency(deliveryCost)} small />
                </dl>
              </details>
              {data.settings.warnBelowRecommended && hasPriceWarning && <p className="mt-2 text-[13px] font-semibold text-amber-800">Revisa los precios marcados antes de registrar.</p>}
              {formError && <p role="alert" className="mt-3 rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger">{formError}</p>}
              {/* Teléfono: barra fija abajo con el total. Computadora: botón dentro del resumen. */}
              <div className="fixed inset-x-0 bottom-0 z-40 border-t border-cs-line bg-cs-surface/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur lg:static lg:mt-4 lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
                <div className="mx-auto flex max-w-2xl items-center gap-3">
                  <div className="min-w-0 lg:hidden"><p className="text-xs font-semibold text-cs-muted">Total</p><p className="text-lg font-extrabold tabular-nums">{formatCurrency(total)}</p></div>
                  <button type="submit" disabled={isSaving || isLoading} className="auth-primary ml-auto inline-flex min-h-[3.25rem] flex-1 items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-60 lg:w-full">
                    {isSaving && <LoaderCircle aria-hidden="true" className="animate-spin" size={18} />}{isSaving ? 'Guardando…' : 'Registrar pedido'}
                  </button>
                </div>
              </div>
            </aside>
          </form>
        )}
      </div>
    </div>
  )
}

function Card({ title, action, children }) {
  return (
    <section className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-[17px] font-bold">{title}</h2>{action}</div>
      {children}
    </section>
  )
}

function Segmented({ label, options, value, onChange }) {
  return (
    <div role="group" aria-label={label} className={`grid gap-1 rounded-2xl bg-cs-sunken p-1 ${options.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
      {options.map((option) => {
        const Icon = option.icon
        const selected = option.id === value
        return (
          <button key={option.id} type="button" aria-pressed={selected} onClick={() => onChange(option.id)} className={`summary-card flex min-h-12 items-center justify-center gap-1.5 rounded-xl px-2 text-center text-[13px] font-bold leading-4 sm:text-sm ${selected ? 'bg-cs-surface text-cs-ink shadow-[0_1px_2px_rgba(11,27,58,0.12)]' : 'text-cs-muted'}`}>
            {Icon && <Icon aria-hidden="true" size={17} />}{option.label}
          </button>
        )
      })}
    </div>
  )
}

function Field({ label, children }) { return <label className="block text-[13px] font-semibold text-cs-muted"><span className="mb-1.5 block">{label}</span>{children}</label> }
function MoneyField({ label, min = 0, value, onChange, required = false }) { return <Field label={label}><div className="relative"><span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-4 text-[15px] font-bold text-cs-muted">C$</span><input type="number" min={min} step="0.01" inputMode="decimal" required={required} value={value} onChange={(event) => onChange(event.target.value)} className="auth-input auth-input--money text-[17px] font-extrabold" /></div></Field> }
function Row({ label, value, strong = false, danger = false, small = false }) { return <div className="flex justify-between gap-4"><dt className={small ? '' : 'text-cs-muted'}>{label}</dt><dd className={`text-right font-bold tabular-nums ${strong ? 'text-amber-800' : ''} ${danger ? 'text-cs-danger' : ''}`}>{value}</dd></div> }

function SaleConfirmation({ sale, onAgain, terms }) {
  return (
    <section className="mx-auto max-w-xl rounded-3xl bg-cs-surface p-5 text-center shadow-cs-card sm:p-7">
      <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-cs-success-soft text-cs-success"><CircleCheck aria-hidden="true" size={28} /></span>
      <h2 className="mt-4 text-2xl font-extrabold">Pedido registrado</h2>
      <p className="mt-1 text-[15px] text-cs-muted">{sale.customerName} · {sale.quantity} {inventoryQuantityLabel(sale.quantity, terms)} · {sale.fulfillmentMethod === 'delivery' ? 'Envío' : 'Retira en tienda'}</p>
      <p className="mt-4 text-[2rem] font-extrabold tabular-nums">{formatCurrency(sale.total)}</p>
      <div className="mt-4 space-y-3 rounded-2xl bg-cs-sunken p-4 text-left">
        {sale.items.map((item, index) => <div key={item.id}><p className="text-sm font-bold">{index + 1}. {item.category?.name} · {item.inventory?.baleCode}</p>{item.priceLines.map((line) => <p key={line.id} className="mt-1 flex justify-between text-sm text-cs-muted"><span>{line.quantity} × {formatCurrency(line.unitPrice)}</span><b className="text-cs-ink tabular-nums">{formatCurrency(line.quantity * line.unitPrice)}</b></p>)}</div>)}
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-2 text-left">
        <ConfirmationRow label="Pagó" value={`${formatCurrency(sale.firstPayment)}${sale.firstPayment ? ` · ${sale.paymentMethod}` : ''}`} />
        <ConfirmationRow label="Queda debiendo" value={formatCurrency(sale.balance)} />
        <ConfirmationRow label="Ganancia estimada" value={formatCurrency(sale.estimatedProfit)} />
      </dl>
      <div className="mt-6 grid gap-2 sm:grid-cols-2">
        <button type="button" onClick={onAgain} className="auth-primary min-h-[3.25rem] rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover">Registrar otra venta</button>
        <Link to="/ventas" className="summary-card inline-flex min-h-[3.25rem] items-center justify-center rounded-2xl px-5 text-[15px] font-bold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft">Ver pedidos</Link>
      </div>
    </section>
  )
}
function ConfirmationRow({ label, value }) { return <div className="rounded-2xl bg-cs-sunken p-3"><dt className="text-xs text-cs-muted">{label}</dt><dd className="mt-0.5 text-sm font-extrabold tabular-nums">{value}</dd></div> }

export default NewSalePage
