import { useEffect, useMemo, useState } from 'react'
import { Boxes, CircleAlert, LoaderCircle, Plus, Save, Shapes, Store, Trash2, Truck } from 'lucide-react'
import { useNavigate, useParams } from 'react-router-dom'
import EmptyState from '../components/common/EmptyState'
import FieldError from '../components/common/FieldError'
import LoadNotice from '../components/common/LoadNotice'
import PageHeader from '../components/common/PageHeader'
import CustomerPicker from '../components/sales/CustomerPicker'
import ProductSaleFields from '../components/sales/ProductSaleFields'
import { isApiConfigured } from '../lib/api'
import { fifoCost, productSaleStock, sellableProducts } from '../utils/productVariants'
import { usePacaData } from '../context/PacaDataContext'
import { useFieldError } from '../hooks/useFieldError'
import { useSaleEditor } from '../hooks/useSaleActions'
import { getBusinessTerms } from '../utils/businessProfile'
import { closeKeyboardOnEnter } from '../utils/touch'
import { formatCurrency } from '../utils/currency'
import { summarizePriceLines } from '../utils/pricing'
import { Card, Field, MoneyField, QuantityStepper, ModeChoice, Segmented, StickySubmit, SummaryRow } from '../components/sales/SaleFormParts'
import { friendlyErrorMessage } from '../utils/errorMessages'

const blankLine = (unitPrice = '') => ({ id: crypto.randomUUID(), quantity: 1, unitPrice })
const blankItem = (categoryId = '') => ({ id: crypto.randomUUID(), categoryId, baleInventoryId: '', priceLines: [blankLine()] })
const blankProductItem = (id = crypto.randomUUID()) => ({ id, kind: 'product', productId: '', variantId: '', priceLines: [blankLine()] })
const isProductItem = (item) => item.kind === 'product'

// Los renglones por producto se reúnen por variante: al guardar, la base vuelve
// a repartirlos por FIFO.
function itemsFromSale(sale, productIdByVariant = new Map()) {
  const grouped = new Map()
  sale.items.forEach((item) => {
    const byVariant = !isApiConfigured && item.productVariantId
    const key = byVariant ? `v:${item.productVariantId}` : item.baleInventoryId
    if (!grouped.has(key)) grouped.set(key, byVariant ? {
      id: crypto.randomUUID(),
      kind: 'product',
      productId: productIdByVariant.get(item.productVariantId) ?? '',
      variantId: item.productVariantId,
      priceLines: [],
    } : {
      id: crypto.randomUUID(),
      categoryId: item.categoryId,
      baleInventoryId: item.baleInventoryId,
      priceLines: [],
    })
    grouped.get(key).priceLines.push({ id: crypto.randomUUID(), quantity: item.quantity, unitPrice: item.unitPrice })
  })
  const items = [...grouped.values()]
  return items.length ? items : [blankItem()]
}

export default function EditSalePage() {
  const { saleId } = useParams()
  const navigate = useNavigate()
  const { data } = usePacaData()
  const { sale, categories, baleInventory, customers, isLoading, error, refetch, updateSale } = useSaleEditor(saleId)
  const terms = getBusinessTerms(data.businessProfile)
  const [form, setForm] = useState(null)
  const [isSaving, setIsSaving] = useState(false)
  const { message, fail, clear, fieldProps, textFor } = useFieldError({ paused: isSaving })
  const setMessage = (text, field) => text ? fail(text, field) : clear()

  const productIdByVariant = useMemo(() => new Map((data.products ?? []).flatMap((product) => product.variants.map((variant) => [variant.id, product.id]))), [data.products])

  useEffect(() => {
    if (sale && !form) setForm({
      items: itemsFromSale(sale, productIdByVariant),
      customerId: sale.customerId ?? 'walk-in',
      customerName: sale.customerId ? sale.customerName : '',
      newCustomerName: '',
      newCustomerPhone: '',
      fulfillmentMethod: sale.fulfillmentMethod,
      deliveryCost: sale.deliveryCost,
      deliveryCharge: sale.deliveryCharge,
      notes: sale.notes,
    })
  }, [form, productIdByVariant, sale])

  const originalQuantityByInventory = useMemo(() => {
    const quantities = new Map()
    sale?.items.forEach((item) => quantities.set(item.baleInventoryId, (quantities.get(item.baleInventoryId) ?? 0) + item.quantity))
    return quantities
  }, [sale])

  // Lo que este pedido ya tenía apartado cuenta como disponible al corregirlo.
  const productStock = useMemo(() => isApiConfigured ? new Map() : productSaleStock(baleInventory, data.bales, originalQuantityByInventory), [baleInventory, data.bales, originalQuantityByInventory])
  const products = useMemo(() => sellableProducts(data.products ?? [], productStock), [data.products, productStock])

  const calculatedItems = useMemo(() => (form?.items ?? []).map((item) => {
    const priceLines = item.priceLines.map((line) => ({ ...line, quantity: Number(line.quantity) || 0, unitPrice: Number(line.unitPrice) || 0 }))
    const totals = summarizePriceLines(priceLines)
    if (isProductItem(item)) {
      const entry = productStock.get(item.variantId)
      const cost = fifoCost(entry, totals.quantity)
      return {
        ...item,
        category: entry && { name: entry.label },
        inventory: entry && { isActive: true, availablePieces: entry.available, recommendedUnitPrice: entry.recommendedUnitPrice, estimatedUnitCost: totals.quantity > 0 ? cost / totals.quantity : entry.rows[0]?.unitCost ?? 0, baleCode: entry.label },
        normalizedPriceLines: priceLines,
        quantity: totals.quantity,
        merchandiseTotal: totals.merchandiseTotal,
        availablePieces: entry?.available ?? 0,
        merchandiseCost: cost,
      }
    }
    const inventory = baleInventory.find((row) => row.id === item.baleInventoryId)
    return {
      ...item,
      inventory,
      category: categories.find((category) => category.id === item.categoryId),
      normalizedPriceLines: priceLines,
      quantity: totals.quantity,
      merchandiseTotal: totals.merchandiseTotal,
      availablePieces: (inventory?.availablePieces ?? 0) + (originalQuantityByInventory.get(item.baleInventoryId) ?? 0),
      merchandiseCost: totals.quantity * (inventory?.estimatedUnitCost ?? 0),
    }
  }), [baleInventory, categories, form, originalQuantityByInventory, productStock])

  if (error && !form) return <div className="min-h-full bg-cs-canvas"><PageHeader title="Editar pedido" backTo="/ventas" /><div className="page-content py-4"><LoadNotice error={error} onRetry={refetch} /></div></div>
  if (!sale && !isLoading) return <div className="min-h-full bg-cs-canvas"><PageHeader title="Pedido no encontrado" backTo="/ventas" /><div className="page-content py-4"><EmptyState icon={CircleAlert} title="Este pedido no está disponible" description="Puede no pertenecer a esta cuenta o haber sido eliminado." /></div></div>
  if (!form || !sale) return <div className="min-h-full bg-cs-canvas"><PageHeader title="Cargando pedido…" backTo="/ventas" /></div>
  if (sale.hasArchivedInventory) return <div className="min-h-full bg-cs-canvas"><PageHeader title="Pedido con inventario en archivo" backTo="/ventas" /><div className="page-content py-4"><p className="rounded-3xl bg-cs-surface p-5 text-[15px] leading-6 text-cs-muted shadow-cs-card">Reactiva las compras de este pedido desde {terms.purchasePlural} → En archivo antes de corregir sus artículos. Los pagos y la deuda se conservan.</p></div></div>

  const hasDelivery = form.fulfillmentMethod === 'delivery'
  const deliveryCost = hasDelivery ? Number(form.deliveryCost) || 0 : 0
  const deliveryCharge = hasDelivery ? Number(form.deliveryCharge) || 0 : 0
  const merchandiseTotal = calculatedItems.reduce((sum, item) => sum + item.merchandiseTotal, 0)
  const merchandiseCost = calculatedItems.reduce((sum, item) => sum + item.merchandiseCost, 0)
  const total = merchandiseTotal + deliveryCharge
  const balance = total - sale.paidAmount
  const estimatedProfit = total - merchandiseCost - deliveryCost

  function update(field, value) { setForm((current) => ({ ...current, [field]: value })); setMessage('') }
  function updateItem(id, field, value) {
    setForm((current) => ({
      ...current,
      items: current.items.map((item) => {
        if (item.id !== id) return item
        if (field === 'kind') return value === 'product' ? blankProductItem(item.id) : { ...blankItem(categories[0]?.id ?? ''), id: item.id }
        if (field === 'productId') {
          const product = products.find((option) => option.id === value)
          const variantId = product?.variants.length === 1 ? product.variants[0].id : ''
          return { ...item, productId: value, variantId, priceLines: [blankLine(productStock.get(variantId)?.recommendedUnitPrice || '')] }
        }
        if (field === 'variantId') return { ...item, variantId: value, priceLines: [blankLine(productStock.get(value)?.recommendedUnitPrice || '')] }
        return {
        ...item,
        [field]: value,
        ...(field === 'categoryId' ? { baleInventoryId: '', priceLines: [blankLine()] } : {}),
        ...(field === 'baleInventoryId' ? { priceLines: [blankLine(baleInventory.find((inventory) => inventory.id === value)?.recommendedUnitPrice || '')] } : {}),
        }
      }),
    }))
    setMessage('')
  }
  function updateLine(itemId, lineId, field, value) {
    setForm((current) => ({ ...current, items: current.items.map((item) => item.id === itemId ? { ...item, priceLines: item.priceLines.map((line) => line.id === lineId ? { ...line, [field]: value } : line) } : item) }))
    setMessage('')
  }
  function addItem() { setForm((current) => ({ ...current, items: [...current.items, categories.length || !products.length ? blankItem(categories[0]?.id ?? '') : blankProductItem()] })) }
  function removeItem(id) { setForm((current) => current.items.length === 1 ? current : { ...current, items: current.items.filter((item) => item.id !== id) }) }
  function addLine(itemId) {
    const recommended = calculatedItems.find((item) => item.id === itemId)?.inventory?.recommendedUnitPrice || ''
    setForm((current) => ({ ...current, items: current.items.map((item) => item.id === itemId ? { ...item, priceLines: [...item.priceLines, blankLine(recommended)] } : item) }))
  }
  function removeLine(itemId, lineId) {
    setForm((current) => ({ ...current, items: current.items.map((item) => item.id === itemId && item.priceLines.length > 1 ? { ...item, priceLines: item.priceLines.filter((line) => line.id !== lineId) } : item) }))
  }

  async function submit(event) {
    event.preventDefault()
    const incompleteProduct = calculatedItems.findIndex((item) => isProductItem(item) && !item.inventory)
    if (incompleteProduct >= 0) return setMessage('Elige el producto y su variante de cada artículo.', `items[${incompleteProduct}].${calculatedItems[incompleteProduct].productId ? 'variantId' : 'productId'}`)
    const incomplete = calculatedItems.findIndex((item) => !item.category || !item.inventory || item.inventory.isActive === false)
    if (incomplete >= 0) return setMessage(`Selecciona la categoría y ${terms.purchaseSingularLower} de cada artículo.`, `items[${incomplete}].baleInventoryId`)
    const itemKey = (item) => isProductItem(item) ? `v:${item.variantId}` : `i:${item.baleInventoryId}`
    const repeated = calculatedItems.findIndex((item, index) => calculatedItems.findIndex((other) => itemKey(other) === itemKey(item)) !== index)
    if (repeated >= 0) return setMessage(isProductItem(calculatedItems[repeated]) ? 'No repitas la misma variante; reúne sus precios en un solo artículo.' : `No repitas la misma categoría y ${terms.purchaseSingularLower}; reúne sus precios en un solo artículo.`, `items[${repeated}].${isProductItem(calculatedItems[repeated]) ? 'variantId' : 'baleInventoryId'}`)
    for (const [itemIndex, item] of calculatedItems.entries()) {
      const badLine = item.normalizedPriceLines.findIndex((line) => !Number.isInteger(line.quantity) || line.quantity < 1 || line.unitPrice <= 0)
      if (badLine >= 0) return setMessage('Cada precio necesita una cantidad entera y un monto mayores que cero.', `items[${itemIndex}].priceLines[${badLine}].${item.normalizedPriceLines[badLine].unitPrice <= 0 ? 'unitPrice' : 'quantity'}`)
      if (isProductItem(item) && item.quantity > item.availablePieces) return setMessage(`Solo hay ${item.availablePieces} disponibles de ${item.category.name} para este pedido.`, `items[${itemIndex}].priceLines[0].quantity`)
      if (item.quantity > item.availablePieces) return setMessage(`${item.inventory.baleCode} solo permite ${item.availablePieces} ${terms.inventoryUnitPluralLower} en este pedido.`, `items[${itemIndex}].priceLines[0].quantity`)
    }
    if (form.customerId === 'new' && !form.newCustomerName.trim()) return setMessage('Escribe el nombre del cliente nuevo.', 'newCustomer.name')
    if (hasDelivery && form.customerId === 'walk-in') return setMessage('Elige un cliente para realizar el envío.', 'customerId')
    if (hasDelivery && deliveryCost <= 0) return setMessage('Ingresa el costo real del delivery.', 'deliveryCost')
    if (form.customerId === 'walk-in' && balance > 0) return setMessage('Elige un cliente para conservar un saldo pendiente.', 'customerId')
    if (balance < 0) return setMessage(`El nuevo total no puede ser menor que los ${formatCurrency(sale.paidAmount)} ya pagados.`)

    setIsSaving(true)
    setMessage('')
    try {
      await updateSale({
        items: calculatedItems.map((item) => isProductItem(item)
          ? { productVariantId: item.variantId, priceLines: item.normalizedPriceLines }
          : { categoryId: item.categoryId, baleInventoryId: item.baleInventoryId, priceLines: item.normalizedPriceLines }),
        customerId: form.customerId,
        newCustomer: { name: form.newCustomerName, phone: form.newCustomerPhone },
        fulfillmentMethod: form.fulfillmentMethod,
        deliveryCost,
        deliveryCharge,
        notes: form.notes,
      })
      navigate('/ventas', { replace: true })
    } catch (saveError) { setMessage(friendlyErrorMessage(saveError, 'No fue posible editar el pedido.'), saveError.field) }
    finally { setIsSaving(false) }
  }

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader eyebrow={sale.customerName} title="Editar pedido" backTo="/ventas" />
      <div className="page-content pb-[calc(6.5rem+env(safe-area-inset-bottom))] pt-3 lg:pb-8">
        <form onSubmit={submit} onKeyDown={closeKeyboardOnEnter} className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,22rem)] lg:gap-6">
          <div className="min-w-0 space-y-4">
            {sale.deliveryStatus === 'delivered' && <p className="flex gap-2 rounded-2xl bg-amber-50 p-4 text-sm font-semibold text-amber-900"><CircleAlert aria-hidden="true" className="mt-0.5 shrink-0" size={18} />Este pedido ya fue entregado. El cambio quedará en el historial y no altera los pagos recibidos.</p>}

            <Card title="Artículos" action={<button type="button" onClick={addItem} className="summary-card inline-flex min-h-11 items-center gap-1.5 rounded-2xl bg-cs-accent-soft px-3.5 text-[13px] font-bold text-cs-on-accent-soft hover:bg-[#c8ebe9]"><Plus aria-hidden="true" size={16} strokeWidth={2.6} />Otro artículo</button>}>
              <div className="space-y-3">
                {calculatedItems.map((item, index) => {
                  const isProduct = isProductItem(item)
                  const options = baleInventory.filter((inventory) => inventory.isActive !== false && inventory.purchaseMode !== 'units' && inventory.categoryId === item.categoryId && ((inventory.availablePieces + (originalQuantityByInventory.get(inventory.id) ?? 0)) > 0 || inventory.id === item.baleInventoryId))
                  return (
                    <article key={item.id} className={`space-y-3 ${calculatedItems.length > 1 ? 'rounded-3xl bg-cs-sunken/60 p-3 sm:p-4' : ''}`}>
                      {calculatedItems.length > 1 && <div className="flex items-center justify-between gap-3"><h3 className="text-sm font-extrabold">Artículo {index + 1}</h3><button type="button" onClick={() => removeItem(item.id)} className="summary-card grid size-11 place-items-center rounded-full text-cs-danger hover:bg-cs-danger-soft" aria-label={`Quitar artículo ${index + 1}`}><Trash2 aria-hidden="true" size={18} /></button></div>}
                      {categories.length > 0 && products.length > 0 && <ModeChoice compact label={`Tipo del artículo ${index + 1}`} options={[{ id: 'batch', label: 'Por lote', icon: Boxes, hint: 'De una compra por lote' }, { id: 'product', label: 'Por producto', icon: Shapes, hint: 'Un producto con su variante' }]} value={isProduct ? 'product' : 'batch'} onChange={(value) => value !== (isProduct ? 'product' : 'batch') && updateItem(item.id, 'kind', value)} />}
                      {isProduct ? <ProductSaleFields item={item} itemIndex={index} products={products} onChange={(field, value) => updateItem(item.id, field, value)} fieldProps={fieldProps} textFor={textFor} /> : <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="Categoría"><select className="auth-input" value={item.categoryId} onChange={(event) => updateItem(item.id, 'categoryId', event.target.value)}>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></Field>
                        <Field label={`${terms.purchaseSingular} de origen`} error={textFor(`items[${index}].baleInventoryId`)}><select {...fieldProps(`items[${index}].baleInventoryId`)} className="auth-input" required value={item.baleInventoryId} onChange={(event) => updateItem(item.id, 'baleInventoryId', event.target.value)}><option value="">Selecciona {terms.purchaseSingularLower}</option>{options.map((inventory) => <option key={inventory.id} value={inventory.id}>{inventory.baleCode} · {inventory.availablePieces + (originalQuantityByInventory.get(inventory.id) ?? 0)} disponibles</option>)}</select></Field>
                      </div>}
                      <div className="space-y-2">
                        {item.priceLines.map((line, lineIndex) => (
                          <div key={line.id} className="rounded-2xl bg-cs-sunken p-3">
                            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
                              <QuantityStepper name={`items[${index}].priceLines[${lineIndex}].quantity`} id={`edit-quantity-${line.id}`} label={item.priceLines.length > 1 ? `Cantidad ${lineIndex + 1}` : 'Cantidad'} value={line.quantity} onChange={(value) => updateLine(item.id, line.id, 'quantity', value)} />
                              <MoneyField inputProps={fieldProps(`items[${index}].priceLines[${lineIndex}].unitPrice`)} label={`Precio por ${terms.inventoryUnitSingularLower}`} value={line.unitPrice} onChange={(value) => updateLine(item.id, line.id, 'unitPrice', value)} required />
                              {item.priceLines.length > 1 ? <button type="button" onClick={() => removeLine(item.id, line.id)} className="summary-card mb-1 grid size-11 place-items-center rounded-full text-cs-danger hover:bg-cs-danger-soft" aria-label="Quitar precio"><Trash2 aria-hidden="true" size={17} /></button> : <span />}
                            </div>
                            <p className="mt-2 text-right text-[13px] text-cs-muted">Subtotal <b className="text-cs-ink tabular-nums">{formatCurrency((Number(line.quantity) || 0) * (Number(line.unitPrice) || 0))}</b></p>
                          </div>
                        ))}
                      </div>
                      <button type="button" onClick={() => addLine(item.id)} className="summary-card inline-flex min-h-11 items-center gap-1 rounded-xl px-1 text-[13px] font-bold text-cs-accent"><Plus aria-hidden="true" size={15} />Vendí algunas a otro precio</button>
                    </article>
                  )
                })}
              </div>
            </Card>

            <Card title="Cliente">
              {customers ? (
                <>
                  <label htmlFor="edit-sale-customer" className="sr-only">Cliente</label>
                  <select {...fieldProps('customerId')} id="edit-sale-customer" className="auth-input" value={form.customerId} onChange={(event) => update('customerId', event.target.value)}><option value="walk-in">Venta de mostrador</option>{customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select>
                  <FieldError>{textFor('customerId')}</FieldError>
                </>
              ) : (
                <>
                  <CustomerPicker customerId={form.customerId} customerName={form.customerName} onSelect={(selection) => { setForm((current) => ({ ...current, ...selection })); clear() }} fieldProps={fieldProps('customerId')} />
                  <FieldError>{textFor('customerId')}</FieldError>
                  {form.customerId === 'new' && <div className="mt-4 grid gap-3 sm:grid-cols-2"><Field label="Nombre completo" error={textFor('newCustomer.name')}><input {...fieldProps('newCustomer.name')} value={form.newCustomerName} onChange={(event) => update('newCustomerName', event.target.value)} className="auth-input" /></Field><Field label="Teléfono" error={textFor('newCustomer.phone')}><input {...fieldProps('newCustomer.phone')} type="tel" value={form.newCustomerPhone} onChange={(event) => update('newCustomerPhone', event.target.value)} className="auth-input" /></Field></div>}
                </>
              )}
            </Card>

            <Card title="Entrega">
              <Segmented label="Forma de entrega" options={[{ id: 'pickup', label: 'Retira en tienda', icon: Store }, { id: 'delivery', label: 'Envío', icon: Truck }]} value={form.fulfillmentMethod} onChange={(value) => update('fulfillmentMethod', value)} />
              {hasDelivery && <div className="mt-4 grid gap-3 sm:grid-cols-2"><MoneyField inputProps={fieldProps('deliveryCost')} error={textFor('deliveryCost')} label="Costo real del delivery" value={form.deliveryCost} onChange={(value) => update('deliveryCost', value)} required /><MoneyField label="Cobro de delivery al cliente" value={form.deliveryCharge} onChange={(value) => update('deliveryCharge', value)} /></div>}
            </Card>

            <Card title="Notas">
              <label htmlFor="edit-sale-notes" className="sr-only">Notas</label>
              <textarea id="edit-sale-notes" className="auth-input resize-y" rows="3" maxLength="1000" value={form.notes ?? ''} onChange={(event) => update('notes', event.target.value)} placeholder="Opcional: detalle de la entrega o del cambio" />
            </Card>
          </div>

          <aside className="rounded-3xl bg-cs-surface p-5 shadow-cs-card lg:sticky lg:top-6">
            <h2 className="text-[17px] font-bold">Nuevo resumen</h2>
            <div className="mt-3 rounded-2xl bg-cs-panel p-4 text-white">
              <p className="text-xs font-bold uppercase tracking-[0.06em] text-cs-on-panel-muted">Nuevo total</p>
              <p className="mt-1 text-[2rem] font-extrabold leading-9 tabular-nums">{formatCurrency(total)}</p>
              <p className="mt-1 text-[13px] text-cs-on-panel-muted">Antes: {formatCurrency(sale.total)}</p>
            </div>
            <dl className="mt-3 space-y-2 text-[15px]">
              <SummaryRow label="Ya pagado" value={formatCurrency(sale.paidAmount)} />
              <SummaryRow label="Queda debiendo" value={formatCurrency(Math.max(0, balance))} strong={balance > 0} />
              <SummaryRow label="Ganancia estimada" value={`${estimatedProfit < 0 ? '−' : ''}${formatCurrency(Math.abs(estimatedProfit))}`} danger={estimatedProfit < 0} />
            </dl>
            <p className="mt-3 rounded-2xl bg-cs-sunken p-3 text-[13px] leading-5 text-cs-muted">Los pagos ya registrados no cambian. Si el nuevo total queda por debajo de lo pagado, primero resuelve la devolución.</p>
            {message && <p role="alert" className="mt-3 rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger">{message}</p>}
            <StickySubmit totalLabel="Nuevo total" total={formatCurrency(total)}>
              <button type="submit" disabled={isSaving} className="auth-primary ml-auto inline-flex min-h-[3.25rem] flex-1 items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-60 lg:w-full">
                {isSaving ? <LoaderCircle aria-hidden="true" className="animate-spin" size={18} /> : <Save aria-hidden="true" size={18} />}{isSaving ? 'Guardando…' : 'Guardar pedido'}
              </button>
            </StickySubmit>
          </aside>
        </form>
      </div>
    </div>
  )
}
