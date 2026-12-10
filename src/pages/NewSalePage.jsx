import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Boxes, ChevronDown, CircleCheck, LoaderCircle, PackageX, Plus, Shapes, Store, Trash2, Truck } from 'lucide-react'
import { Link } from 'react-router-dom'
import DraftNotice from '../components/common/DraftNotice'
import EmptyState from '../components/common/EmptyState'
import FieldError from '../components/common/FieldError'
import LoadNotice from '../components/common/LoadNotice'
import PageHeader from '../components/common/PageHeader'
import CustomerPicker from '../components/sales/CustomerPicker'
import ProductSaleFields, { QuickProductAdd } from '../components/sales/ProductSaleFields'
import { isApiConfigured } from '../lib/api'
import { fifoCost, productSaleStock, sellableProducts } from '../utils/productVariants'
import { formatCurrency } from '../utils/currency'
import { usePacaData } from '../context/PacaDataContext'
import { getBusinessTerms, inventoryQuantityLabel } from '../utils/businessProfile'
import { closeKeyboardOnEnter } from '../utils/touch'
import { paymentMethods } from '../utils/paymentMethods'
import { summarizePriceLines } from '../utils/pricing'
import { pickOldestInventory } from '../utils/baleFinancials'
import { Card, Field, MoneyField, QuantityStepper, ModeChoice, Segmented, StickySubmit, SummaryRow } from '../components/sales/SaleFormParts'
import { friendlyErrorMessage } from '../utils/errorMessages'
import { useFieldError } from '../hooks/useFieldError'
import { useFormDraft, useSavedDraft } from '../hooks/useFormDraft'
import { useSaleActions } from '../hooks/useSaleActions'
import { useSaleForm } from '../hooks/useSaleForm'
import { useCustomerMatches } from '../hooks/useCustomers'
import { isSaleDraft, saleHasContent } from '../lib/formDrafts'
import { saleDateLimits, validateSaleDate } from '../utils/saleDate'

const paymentStatuses = [
  { id: 'paid', label: 'Pagó todo' },
  { id: 'partial', label: 'Abonó una parte' },
  { id: 'pending', label: 'Quedó debiendo' },
]

const blankPriceLine = (unitPrice = '') => ({ id: crypto.randomUUID(), quantity: 1, unitPrice })
const blankItem = (categoryId = '', baleInventoryId = '', unitPrice = '') => ({ id: crypto.randomUUID(), categoryId, baleInventoryId, priceLines: [blankPriceLine(unitPrice)] })
const blankProductItem = (id = crypto.randomUUID()) => ({ id, kind: 'product', productId: '', variantId: '', priceLines: [blankPriceLine()] })
const isProductItem = (item) => item.kind === 'product'
const initialSaleForm = (settings = {}) => ({
  items: [blankItem()],
  customerId: 'walk-in',
  customerName: '',
  newCustomerName: '',
  newCustomerPhone: '',
  fulfillmentMethod: 'pickup',
  handedOver: true,
  deliveryCost: settings.defaultDeliveryCost ?? 0,
  deliveryCharge: settings.defaultDeliveryCharge ?? 0,
  paymentStatus: settings.defaultPaymentStatus ?? 'paid',
  paymentMethod: settings.defaultPaymentMethod ?? 'cash',
  paidAmount: '',
  soldOn: '',
})

// Por defecto la venta es de hoy. "¿Fue otro día?" abre la fecha para anotar
// una venta olvidada (hasta 90 días atrás).
function SaleDateField({ value, onChange, inputProps, error }) {
  const [open, setOpen] = useState(Boolean(value))
  const { today, min } = saleDateLimits()
  if (!open) {
    return <button type="button" onClick={() => { setOpen(true); onChange(today) }} className="mt-3 inline-flex min-h-11 items-center text-sm font-bold text-cs-accent underline-offset-4 hover:underline">¿Fue otro día? Cambiar fecha</button>
  }
  return (
    <div className="mt-4">
      <Field label="Fecha de la venta" error={error}>
        <input {...inputProps} type="date" value={value || today} min={min} max={today} onChange={(event) => onChange(event.target.value)} className="auth-input" />
      </Field>
      {value && value !== today && <p className="mt-1.5 text-[13px] font-semibold text-amber-800">Se anotará como venta del {new Intl.DateTimeFormat('es-NI', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${value}T12:00:00Z`))}.</p>}
      <button type="button" onClick={() => { setOpen(false); onChange('') }} className="mt-1 inline-flex min-h-11 items-center text-sm font-bold text-cs-muted underline-offset-4 hover:underline">Fue hoy</button>
    </div>
  )
}

function NewSalePage() {
  const { data } = usePacaData()
  const source = useSaleForm()
  const { isReady, isLoading, error } = source
  const { setDeliveryStatus } = useSaleActions()
  const terms = getBusinessTerms(data.businessProfile)
  const categories = useMemo(() => source.categories.filter((category) => category.availablePieces > 0), [source.categories])
  // Venta por producto: solo con Supabase directo (la API en Go aún no la tiene).
  const productStock = useMemo(() => isApiConfigured ? new Map() : productSaleStock(source.baleInventory, data.bales), [source.baleInventory, data.bales])
  const products = useMemo(() => sellableProducts(data.products ?? [], productStock), [data.products, productStock])
  const hasProducts = products.length > 0
  const savedDraft = useSavedDraft('sale', isSaleDraft)
  const itemsTouched = useRef(Boolean(savedDraft))
  const [form, setForm] = useState(() => ({ ...initialSaleForm(data.settings), ...savedDraft?.form }))
  const [settingsApplied, setSettingsApplied] = useState(Boolean(savedDraft))
  const [completedSale, setCompletedSale] = useState(null)
  const [isSaving, setIsSaving] = useState(false)
  const { message: formError, fail, clear: clearError, fieldProps, textFor } = useFieldError({ paused: isSaving })
  const draft = useFormDraft('sale', savedDraft, { form, hasContent: saleHasContent(form), paused: isSaving || Boolean(completedSale) })

  // Al elegir categoría se propone la compra más antigua con existencias y su precio sugerido.
  const itemForCategory = useCallback((categoryId, base = {}) => {
    const inventory = pickOldestInventory(source.baleInventory, data.bales, categoryId)
    return { ...base, categoryId, baleInventoryId: inventory?.id ?? '', priceLines: [blankPriceLine(inventory?.recommendedUnitPrice || '')] }
  }, [source.baleInventory, data.bales])

  useEffect(() => {
    if (isReady && !isLoading && !settingsApplied) {
      setForm((current) => ({
        ...current,
        items: current.items.map((item, index) => {
          if (index !== 0 || isProductItem(item) || item.categoryId) return item
          if (categories[0]) return itemForCategory(categories[0].id, item)
          return hasProducts ? blankProductItem(item.id) : item
        }),
        paymentStatus: data.settings.defaultPaymentStatus,
        paymentMethod: data.settings.defaultPaymentMethod,
        deliveryCost: data.settings.defaultDeliveryCost,
        deliveryCharge: data.settings.defaultDeliveryCharge,
      }))
      setSettingsApplied(true)
    }
  }, [categories, data.settings, hasProducts, isReady, isLoading, itemForCategory, settingsApplied])

  useEffect(() => {
    if (!categories.length) return
    setForm((current) => ({
      ...current,
      items: current.items.map((item) => isProductItem(item) || categories.some((category) => category.id === item.categoryId)
        ? item
        : itemForCategory(categories[0].id, item)),
    }))
  }, [categories, itemForCategory])

  const calculatedItems = useMemo(() => form.items.map((item) => {
    const priceLines = item.priceLines.map((line) => ({ ...line, quantity: Number(line.quantity) || 0, unitPrice: Number(line.unitPrice) || 0 }))
    const totals = summarizePriceLines(priceLines)
    if (isProductItem(item)) {
      const entry = productStock.get(item.variantId)
      const cost = fifoCost(entry, totals.quantity)
      return {
        ...item,
        // Misma forma que un artículo por lote para avisos, resumen y confirmación.
        category: entry && { name: entry.label },
        inventory: entry && {
          isActive: true,
          availablePieces: entry.available,
          recommendedUnitPrice: entry.recommendedUnitPrice,
          estimatedUnitCost: totals.quantity > 0 ? cost / totals.quantity : entry.rows[0]?.unitCost ?? 0,
          baleCode: entry.label,
        },
        normalizedPriceLines: priceLines,
        quantity: totals.quantity,
        merchandiseTotal: totals.merchandiseTotal,
        merchandiseCost: cost,
      }
    }
    const inventory = source.baleInventory.find((row) => row.id === item.baleInventoryId)
    return {
      ...item,
      category: categories.find((category) => category.id === item.categoryId),
      inventory,
      normalizedPriceLines: priceLines,
      quantity: totals.quantity,
      merchandiseTotal: totals.merchandiseTotal,
      merchandiseCost: totals.quantity * (inventory?.estimatedUnitCost ?? 0),
    }
  }), [categories, source.baleInventory, form.items, productStock])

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
  const { matches: customerMatches } = useCustomerMatches(form.customerId === 'new' ? { name: form.newCustomerName, phone: form.newCustomerPhone } : { name: '', phone: '' })
  const selectedCustomer = source.customers ? source.customers.find((customer) => customer.id === form.customerId) : form.customerName && { name: form.customerName }
  const customerName = form.customerId === 'new' ? form.newCustomerName.trim() || 'Cliente nuevo' : selectedCustomer?.name || 'Venta de mostrador'

  function update(field, value) {
    setForm((current) => ({ ...current, [field]: value }))
    clearError()
  }

  function updateItem(itemId, field, value) {
    itemsTouched.current = true
    setForm((current) => ({
      ...current,
      items: current.items.map((item) => {
        if (item.id !== itemId) return item
        if (field === 'kind') return value === 'product' ? blankProductItem(item.id) : itemForCategory(categories[0]?.id ?? '', { id: item.id })
        if (field === 'categoryId') return itemForCategory(value, item)
        if (field === 'productId') {
          const product = products.find((option) => option.id === value)
          const variantId = product?.variants.length === 1 ? product.variants[0].id : ''
          return { ...item, productId: value, variantId, priceLines: [blankPriceLine(productStock.get(variantId)?.recommendedUnitPrice || '')] }
        }
        if (field === 'variantId') return { ...item, variantId: value, priceLines: [blankPriceLine(productStock.get(value)?.recommendedUnitPrice || '')] }
        return {
          ...item,
          [field]: value,
          ...(field === 'baleInventoryId' ? {
            priceLines: [blankPriceLine(source.baleInventory.find((inventory) => inventory.id === value)?.recommendedUnitPrice || '')],
          } : {}),
        }
      }),
    }))
    clearError()
  }

  function updatePriceLine(itemId, lineId, field, value) {
    itemsTouched.current = true
    setForm((current) => ({
      ...current,
      items: current.items.map((item) => item.id === itemId ? {
        ...item,
        priceLines: item.priceLines.map((line) => line.id === lineId ? { ...line, [field]: value } : line),
      } : item),
    }))
    clearError()
  }

  // Venta rápida: +1 si la variante ya está; si no, ocupa un artículo vacío o agrega uno.
  function quickAdd(productId, variantId) {
    const replaceProposed = !itemsTouched.current
    itemsTouched.current = true
    setForm((current) => {
      const existing = current.items.find((item) => isProductItem(item) && item.variantId === variantId)
      if (existing) {
        return { ...current, items: current.items.map((item) => item === existing ? {
          ...item, priceLines: item.priceLines.map((line, index) => index === 0 ? { ...line, quantity: (Number(line.quantity) || 0) + 1 } : line),
        } : item) }
      }
      const filled = { kind: 'product', productId, variantId, priceLines: [blankPriceLine(productStock.get(variantId)?.recommendedUnitPrice || '')] }
      const empty = current.items.find((item) => isProductItem(item) ? !item.productId : !item.baleInventoryId)
      // El primer artículo que la app propuso sola (sin tocarlo) se reemplaza.
      if (current.items.length === 1 && (empty || replaceProposed)) return { ...current, items: [{ ...filled, id: current.items[0].id }] }
      if (empty && isProductItem(empty)) return { ...current, items: current.items.map((item) => item === empty ? { ...filled, id: item.id } : item) }
      return { ...current, items: [...current.items, { ...filled, id: crypto.randomUUID() }] }
    })
    clearError()
  }

  function addItem() {
    setForm((current) => ({ ...current, items: [...current.items, categories.length ? itemForCategory(categories[0].id, { id: crypto.randomUUID() }) : blankProductItem()] }))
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
    itemsTouched.current = false
    draft.clear()
    setCompletedSale(null)
    clearError()
    setForm(initialSaleForm(data.settings))
    setSettingsApplied(false)
    window.scrollTo(0, 0)
  }

  // Con la API, un envío sin confirmar se repite igual antes de editar nada.
  const isLocked = source.canResend && draft.notice === 'uncertain' && Boolean(draft.getPendingRequest())

  async function handleSubmit(event) {
    event.preventDefault()
    if (isLocked) return send(null, draft.getPendingRequest())
    if (!calculatedItems.length) return fail('Agrega al menos un artículo.')
    const incompleteProduct = calculatedItems.findIndex((item) => isProductItem(item) && !item.inventory)
    if (incompleteProduct >= 0) return fail('Elige el producto y su variante de cada artículo.', `items[${incompleteProduct}].${calculatedItems[incompleteProduct].productId ? 'variantId' : 'productId'}`)
    const incomplete = calculatedItems.findIndex((item) => !item.category || !item.inventory || item.inventory.isActive === false)
    if (incomplete >= 0) return fail(`Selecciona la categoría y ${terms.purchaseSingularLower} activa de cada artículo.`, `items[${incomplete}].baleInventoryId`)
    const itemKey = (item) => isProductItem(item) ? `v:${item.variantId}` : `i:${item.baleInventoryId}`
    const repeated = calculatedItems.findIndex((item, index) => calculatedItems.findIndex((other) => itemKey(other) === itemKey(item)) !== index)
    if (repeated >= 0) return fail(isProductItem(calculatedItems[repeated]) ? 'No repitas la misma variante; agrega sus precios dentro del mismo artículo.' : `No repitas la misma categoría y ${terms.purchaseSingularLower}; agrega sus precios dentro del mismo artículo.`, `items[${repeated}].${isProductItem(calculatedItems[repeated]) ? 'variantId' : 'baleInventoryId'}`)
    for (const [itemIndex, item] of calculatedItems.entries()) {
      const badLine = item.normalizedPriceLines.findIndex((line) => !Number.isInteger(line.quantity) || line.quantity < 1 || line.unitPrice <= 0)
      if (badLine >= 0) return fail('Cada precio necesita una cantidad entera y un monto mayores que cero.', `items[${itemIndex}].priceLines[${badLine}].${item.normalizedPriceLines[badLine].unitPrice <= 0 ? 'unitPrice' : 'quantity'}`)
      if (isProductItem(item) && item.quantity > item.inventory.availablePieces) return fail(`Solo hay ${item.inventory.availablePieces} disponibles de ${item.category.name}.`, `items[${itemIndex}].priceLines[0].quantity`)
      if (item.quantity > item.inventory.availablePieces) return fail(`${item.inventory.baleCode} solo tiene ${item.inventory.availablePieces} ${terms.inventoryUnitPluralLower} disponibles de ${item.category.name}.`, `items[${itemIndex}].priceLines[0].quantity`)
    }
    if (form.customerId === 'new' && !form.newCustomerName.trim()) return fail('Escribe el nombre del cliente nuevo.', 'newCustomer.name')
    if (hasDelivery && form.customerId === 'walk-in') return fail('Elige o crea un cliente para realizar el envío.', 'customerId')
    if (hasDelivery && deliveryCost <= 0) return fail('El costo real del delivery es obligatorio solamente cuando hay envío.', 'deliveryCost')
    if (deliveryCharge < 0) return fail('El cobro de delivery no puede ser negativo.', 'deliveryCharge')
    if (form.paymentStatus !== 'paid' && form.customerId === 'walk-in') return fail('Elige un cliente para dejar un saldo pendiente.', 'customerId')
    if (form.paymentStatus === 'partial' && (!(firstPayment > 0) || firstPayment >= total)) return fail('El primer pago debe ser mayor que cero y menor que el total.', 'paidAmount')
    const dateProblem = validateSaleDate(form.soldOn)
    if (dateProblem) return fail(dateProblem, 'soldOn')

    const order = {
      items: calculatedItems.map((item) => isProductItem(item)
        ? { productVariantId: item.variantId, priceLines: item.normalizedPriceLines }
        : { categoryId: item.categoryId, baleInventoryId: item.baleInventoryId, priceLines: item.normalizedPriceLines }),
      customerId: form.customerId,
      newCustomer: { name: form.newCustomerName, phone: form.newCustomerPhone },
      fulfillmentMethod: form.fulfillmentMethod,
      deliveryCost,
      deliveryCharge,
      paymentStatus: form.paymentStatus,
      paymentMethod: form.paymentMethod,
      paidAmount: firstPayment,
      soldOn: form.soldOn,
    }
    await send(order, source.createRequest(order))
  }

  async function send(order, request) {
    setIsSaving(true)
    clearError()
    draft.markSubmitted(request)
    try {
      // Si la venta falla, el reintento usa el cliente ya creado.
      const createdSale = await source.submitSale(order, request, (customerId) => setForm((current) => ({ ...current, customerId })))
      draft.clear()
      window.scrollTo(0, 0)
      // Venta en tienda que el cliente ya se llevó: queda entregada, no "Por preparar".
      let deliveryNotice = ''
      // Solo una venta pagada completa puede quedar entregada (regla de la base).
      const canHandOver = !hasDelivery && form.handedOver && form.paymentStatus === 'paid'
      if (canHandOver && createdSale?.id) {
        try { await setDeliveryStatus(createdSale, 'delivered') }
        catch { deliveryNotice = 'La venta se guardó, pero no pudimos marcarla como entregada. Hazlo desde Pedidos.' }
      }
      setCompletedSale({
        deliveryNotice,
        handedOver: canHandOver && !deliveryNotice,
        customerName, fulfillmentMethod: form.fulfillmentMethod, items: calculatedItems,
        quantity, total, firstPayment, balance,
        paymentMethod: paymentMethods.find((method) => method.id === form.paymentMethod)?.label,
        estimatedProfit,
      })
    } catch (saveError) {
      draft.markFailed(source.isRejected(saveError))
      fail(friendlyErrorMessage(saveError, 'No fue posible registrar la venta.'), saveError.field)
    } finally {
      setIsSaving(false)
    }
  }

  if (completedSale) {
    return (
      <div className="min-h-full bg-cs-canvas text-cs-ink">
        <PageHeader title="Nueva venta" backTo="/ventas" />
        <div className="page-content py-4"><SaleConfirmation sale={completedSale} terms={terms} onAgain={startNewSale} /></div>
      </div>
    )
  }
  const hasInventory = categories.length > 0 || hasProducts

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Nueva venta" backTo="/ventas" />
      <div className="page-content pb-[calc(6.5rem+env(safe-area-inset-bottom))] pt-3 lg:pb-8">
        <DraftNotice notice={draft.notice} listPath="/ventas" listLabel="Ver pedidos" onDiscard={startNewSale} onResend={isLocked ? () => send(null, draft.getPendingRequest()) : undefined} disabled={isSaving} />
        {!isReady ? <LoadNotice error={error} onRetry={source.refetch} label="Cargando inventario…" /> : !isLoading && !error && !hasInventory && !isLocked ? <EmptyState icon={PackageX} title="No hay inventario disponible para vender" description={`Registra primero ${terms.purchaseSingularLower} con inventario.`} action={{ to: '/pacas/nueva', label: `Registrar ${terms.purchaseSingularLower}` }} /> : (
          <form className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,22rem)] lg:gap-6" onSubmit={handleSubmit} onKeyDown={closeKeyboardOnEnter}>
            <div inert={isLocked || isSaving} className={`min-w-0 space-y-4 ${isLocked ? 'opacity-60' : ''}`}>
              <Card title="¿Qué vendiste?" action={<button type="button" onClick={addItem} className="summary-card inline-flex min-h-11 items-center gap-1.5 rounded-2xl bg-cs-accent-soft px-3.5 text-[13px] font-bold text-cs-on-accent-soft hover:bg-[#c8ebe9]"><Plus aria-hidden="true" size={16} strokeWidth={2.6} />Otro artículo</button>}>
                <div className="space-y-3">
                  {hasProducts && <QuickProductAdd products={products} onAdd={quickAdd} />}
                  {calculatedItems.map((item, itemIndex) => {
                    const isProduct = isProductItem(item)
                    const baleOptions = source.baleInventory.filter((inventory) => inventory.isActive !== false && inventory.purchaseMode !== 'units' && inventory.categoryId === item.categoryId && inventory.availablePieces > 0)
                    return (
                      <article key={item.id} className={`space-y-3 ${calculatedItems.length > 1 ? 'rounded-3xl bg-cs-sunken/60 p-3 sm:p-4' : ''}`}>
                        {calculatedItems.length > 1 && <div className="flex items-center justify-between gap-3"><h3 className="text-sm font-extrabold">Artículo {itemIndex + 1}</h3><button type="button" onClick={() => removeItem(item.id)} className="summary-card grid size-11 place-items-center rounded-full text-cs-danger hover:bg-cs-danger-soft" aria-label={`Quitar artículo ${itemIndex + 1}`}><Trash2 aria-hidden="true" size={18} /></button></div>}
                        {categories.length > 0 && hasProducts && <ModeChoice compact label={`Tipo del artículo ${itemIndex + 1}`} options={[{ id: 'batch', label: 'Por lote', icon: Boxes, hint: 'De una compra por lote' }, { id: 'product', label: 'Por producto', icon: Shapes, hint: 'Un producto con su variante' }]} value={isProduct ? 'product' : 'batch'} onChange={(value) => value !== (isProduct ? 'product' : 'batch') && updateItem(item.id, 'kind', value)} />}
                        {isProduct ? <ProductSaleFields item={item} itemIndex={itemIndex} products={products} onChange={(field, value) => updateItem(item.id, field, value)} fieldProps={fieldProps} textFor={textFor} /> : <div className="grid gap-3 sm:grid-cols-2">
                          <Field label="Categoría"><select value={item.categoryId} onChange={(event) => updateItem(item.id, 'categoryId', event.target.value)} className="auth-input">{categories.map((category) => <option key={category.id} value={category.id}>{category.name} · {category.availablePieces} disponibles</option>)}</select></Field>
                          <Field label={`${terms.purchaseSingular} de origen`} error={textFor(`items[${itemIndex}].baleInventoryId`)}><select {...fieldProps(`items[${itemIndex}].baleInventoryId`)} required value={item.baleInventoryId} onChange={(event) => updateItem(item.id, 'baleInventoryId', event.target.value)} className="auth-input"><option value="">Selecciona {terms.purchaseSingularLower}</option>{baleOptions.map((inventory) => <option key={inventory.id} value={inventory.id}>{inventory.baleCode} · {inventory.availablePieces} disponibles</option>)}</select></Field>
                        </div>}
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
                                  <QuantityStepper name={`items[${itemIndex}].priceLines[${lineIndex}].quantity`} id={`quantity-${line.id}`} label={`Cantidad ${lineIndex + 1}`} value={line.quantity} onChange={(value) => updatePriceLine(item.id, line.id, 'quantity', value)} />
                                  <MoneyField inputProps={fieldProps(`items[${itemIndex}].priceLines[${lineIndex}].unitPrice`)} label={`Precio por ${terms.inventoryUnitSingularLower}`} value={line.unitPrice} min="1" onChange={(value) => updatePriceLine(item.id, line.id, 'unitPrice', value)} />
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
                {source.customers ? (
                  <>
                    <label htmlFor="sale-customer" className="sr-only">Cliente</label><select {...fieldProps('customerId')} id="sale-customer" value={form.customerId} onChange={(event) => update('customerId', event.target.value)} className="auth-input"><option value="walk-in">Venta de mostrador</option><option value="new">+ Crear cliente nuevo</option>{source.customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select>
                  </>
                ) : (
                  <CustomerPicker customerId={form.customerId} customerName={form.customerName} onSelect={(selection) => { setForm((current) => ({ ...current, ...selection })); clearError() }} fieldProps={fieldProps('customerId')} />
                )}
                <FieldError>{textFor('customerId')}</FieldError>
                {form.customerId === 'new' && <div className="mt-3 grid gap-3 sm:grid-cols-2"><Field label="Nombre completo" error={textFor('newCustomer.name')}><input {...fieldProps('newCustomer.name')} value={form.newCustomerName} onChange={(event) => update('newCustomerName', event.target.value)} className="auth-input" /></Field><Field label="Teléfono" error={textFor('newCustomer.phone')}><input {...fieldProps('newCustomer.phone')} type="tel" value={form.newCustomerPhone} onChange={(event) => update('newCustomerPhone', event.target.value)} className="auth-input" /></Field></div>}
                {form.customerId === 'new' && customerMatches.length > 0 && (
                  <div role="status" className="mt-3 rounded-2xl bg-amber-50 p-3 text-[13px] leading-5 text-amber-950 ring-1 ring-amber-200">
                    <p className="font-bold">Ya tienes a alguien así. ¿Es la misma persona?</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {customerMatches.map((customer) => (
                        <button key={customer.id} type="button" onClick={() => {
                          setForm((current) => ({ ...current, customerId: customer.id, customerName: customer.name, newCustomerName: '', newCustomerPhone: '' }))
                          clearError()
                          // El aviso desaparece: el foco pasa al cliente elegido.
                          requestAnimationFrame(() => document.querySelector('#sale-customer, [aria-label="Quitar cliente"]')?.focus())
                        }} className="inline-flex min-h-11 max-w-full items-center gap-1 rounded-xl bg-white px-3 text-[14px] font-bold text-cs-ink ring-1 ring-amber-200 hover:bg-amber-100">
                          <span className="truncate">Usar a {customer.name}</span>{customer.phone && <span className="shrink-0 font-medium text-cs-muted">· {customer.phone}</span>}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </Card>

              <Card title="¿Cómo pagó?">
                <Segmented label="Estado del pago" options={paymentStatuses} value={form.paymentStatus} onChange={(value) => update('paymentStatus', value)} />
                {form.paymentStatus !== 'pending' && (
                  <fieldset className="mt-4">
                    <legend className="mb-2 text-[13px] font-semibold text-cs-muted">Método</legend>
                    <div className="flex flex-wrap gap-2">{paymentMethods.map((method) => <button key={method.id} type="button" aria-pressed={form.paymentMethod === method.id} onClick={() => update('paymentMethod', method.id)} className={`summary-card min-h-11 rounded-full px-4 text-sm font-bold ${form.paymentMethod === method.id ? 'bg-cs-accent-soft text-cs-on-accent-soft ring-2 ring-cs-accent' : 'bg-cs-surface text-cs-ink ring-1 ring-cs-line-strong'}`}>{method.label}</button>)}</div>
                  </fieldset>
                )}
                {form.paymentStatus === 'partial' && <div className="mt-4"><MoneyField inputProps={fieldProps('paidAmount')} error={textFor('paidAmount')} label="¿Cuánto abonó?" min="1" value={form.paidAmount} onChange={(value) => update('paidAmount', value)} required /></div>}
                {form.paymentStatus !== 'paid' && form.customerId === 'walk-in' && <p className="mt-3 text-[13px] font-semibold text-amber-800">Elige un cliente para dejarle saldo pendiente.</p>}
              </Card>

              <Card title="Entrega">
                <Segmented label="Forma de entrega" options={[{ id: 'pickup', label: 'Retira en tienda', icon: Store }, { id: 'delivery', label: 'Envío', icon: Truck }]} value={form.fulfillmentMethod} onChange={(value) => update('fulfillmentMethod', value)} />
                {!hasDelivery && form.paymentStatus === 'paid' && (
                  <label className="mt-4 flex min-h-12 items-center gap-3 rounded-2xl bg-cs-sunken px-4 text-[15px] font-semibold">
                    <input type="checkbox" checked={form.handedOver} onChange={(event) => update('handedOver', event.target.checked)} className="size-5 shrink-0 accent-cs-accent" />
                    <span>Ya se lo llevó <span className="block text-[13px] font-medium text-cs-muted">Desmárcalo si lo apartó y lo retira después.</span></span>
                  </label>
                )}
                {!hasDelivery && form.paymentStatus !== 'paid' && (
                  <p className="mt-4 rounded-2xl bg-cs-sunken px-4 py-3 text-[13px] font-medium leading-5 text-cs-muted">Como queda debiendo, el pedido queda en Pedidos y lo marcas entregado cuando termine de pagar.</p>
                )}
                {hasDelivery && <div className="mt-4 grid gap-3 sm:grid-cols-2"><MoneyField inputProps={fieldProps('deliveryCost')} error={textFor('deliveryCost')} label="Costo real del delivery" min="1" value={form.deliveryCost} onChange={(value) => update('deliveryCost', value)} required /><MoneyField label="Cobro de delivery al cliente" value={form.deliveryCharge} onChange={(value) => update('deliveryCharge', value)} /></div>}
                {!isApiConfigured && <SaleDateField value={form.soldOn} onChange={(value) => update('soldOn', value)} inputProps={fieldProps('soldOn')} error={textFor('soldOn')} />}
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
                <SummaryRow label="Paga ahora" value={formatCurrency(firstPayment)} />
                <SummaryRow label="Queda debiendo" value={formatCurrency(balance)} strong={balance > 0} />
                <SummaryRow label="Ganancia estimada" value={`${estimatedProfit < 0 ? '−' : ''}${formatCurrency(Math.abs(estimatedProfit))}`} danger={estimatedProfit < 0} />
              </dl>
              <details className="group mt-2">
                <summary className="summary-card flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-xl text-[13px] font-bold text-cs-accent"><ChevronDown aria-hidden="true" className="transition group-open:rotate-180" size={16} />Ver desglose</summary>
                <dl className="space-y-1.5 pb-1 text-[13px] text-cs-muted">
                  <SummaryRow label="Artículos" value={calculatedItems.length} small />
                  <SummaryRow label="Productos" value={formatCurrency(merchandiseTotal)} small />
                  <SummaryRow label="Cobro de delivery" value={formatCurrency(deliveryCharge)} small />
                  <SummaryRow label="Costo de productos" value={formatCurrency(merchandiseCost)} small />
                  <SummaryRow label="Costo de delivery" value={formatCurrency(deliveryCost)} small />
                </dl>
              </details>
              {data.settings.warnBelowRecommended && hasPriceWarning && <p className="mt-2 text-[13px] font-semibold text-amber-800">Revisa los precios marcados antes de registrar.</p>}
              {formError && <p role="alert" className="mt-3 rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger">{formError}</p>}
              <StickySubmit total={formatCurrency(total)}>
                <button type="submit" disabled={isSaving || isLoading} className="auth-primary ml-auto inline-flex min-h-[3.25rem] flex-1 items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-60 lg:w-full">
                  {isSaving && <LoaderCircle aria-hidden="true" className="animate-spin" size={18} />}{isSaving ? 'Guardando…' : 'Registrar pedido'}
                </button>
              </StickySubmit>
            </aside>
          </form>
        )}
      </div>
    </div>
  )
}

function SaleConfirmation({ sale, onAgain, terms }) {
  return (
    <section className="mx-auto max-w-xl rounded-3xl bg-cs-surface p-5 text-center shadow-cs-card sm:p-7">
      <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-cs-success-soft text-cs-success"><CircleCheck aria-hidden="true" size={28} /></span>
      <h2 className="mt-4 text-2xl font-extrabold">Pedido registrado</h2>
      <p className="mt-1 text-[15px] text-cs-muted">{sale.customerName} · {sale.quantity} {inventoryQuantityLabel(sale.quantity, terms)} · {sale.fulfillmentMethod === 'delivery' ? 'Envío' : sale.handedOver ? 'Entregado en tienda' : 'Retira en tienda'}</p>
      {sale.deliveryNotice && <p role="alert" className="mt-3 rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger">{sale.deliveryNotice}</p>}
      <p className="mt-4 text-[2rem] font-extrabold tabular-nums">{formatCurrency(sale.total)}</p>
      <div className="mt-4 space-y-3 rounded-2xl bg-cs-sunken p-4 text-left">
        {sale.items.map((item, index) => <div key={item.id}><p className="text-sm font-bold">{index + 1}. {item.kind === 'product' ? item.category?.name : `${item.category?.name} · ${item.inventory?.baleCode}`}</p>{item.priceLines.map((line) => <p key={line.id} className="mt-1 flex justify-between text-sm text-cs-muted"><span>{line.quantity} × {formatCurrency(line.unitPrice)}</span><b className="text-cs-ink tabular-nums">{formatCurrency(line.quantity * line.unitPrice)}</b></p>)}</div>)}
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
