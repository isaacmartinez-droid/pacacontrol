import { useMemo, useState } from 'react'
import { CalendarClock, CircleCheck, LoaderCircle, Plus, Search, Trash2 } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { Card, Field, MoneyField, StickySubmit, SummaryRow } from '../sales/SaleFormParts'
import BarcodeScanButton from '../common/BarcodeScanner'
import { usePacaData } from '../../context/PacaDataContext'
import { formatCurrency } from '../../utils/currency'
import { getBusinessDateKey } from '../../utils/dashboardFinancials'
import { friendlyErrorMessage } from '../../utils/errorMessages'
import { calculateLandedCosts, variantLabel } from '../../utils/productVariants'

const clean = (value) => value.trim().replace(/\s+/g, ' ')
const MAX_LINES = 200

// Compra por producto: renglones por variante con cantidad y costo unitario.
// Con `bale` corrige una compra ya registrada: cada variante conserva como
// mínimo lo vendido y dañado, y una variante con movimientos no se puede quitar.
export default function ProductPurchaseForm({ terms, bale = null, inventory = [], storedOtherExpenses = [] }) {
  const { data, registerProductPurchase, updateProductPurchase, isLoading } = usePacaData()
  const navigate = useNavigate()
  const isEdit = Boolean(bale)
  const [purchaseDate, setPurchaseDate] = useState(() => bale?.purchaseDate ?? getBusinessDateKey(new Date()))
  const [transportCost, setTransportCost] = useState(() => String(bale?.acquisitionTransport ?? 0))
  const [otherExpenseItems, setOtherExpenseItems] = useState(() => storedOtherExpenses.map((item) => ({ id: item.id, concept: item.concept, amount: String(item.amount) })))
  const [targetProfitAmount, setTargetProfitAmount] = useState(() => String(bale ? bale.targetProfitAmount : data.settings.defaultTargetProfitAmount ?? 0))
  const [lines, setLines] = useState(() => inventory.filter((row) => row.productVariantId).map((row) => ({
    id: row.id,
    variantId: row.productVariantId,
    quantity: String(row.receivedPieces),
    unitCost: String(row.unitCost),
    expiresOn: row.expiresOn ?? '',
    used: (row.soldPieces ?? 0) + (row.damagedPieces ?? 0),
  })))
  const [query, setQuery] = useState('')
  const [bulk, setBulk] = useState({})
  const [message, setMessage] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [registered, setRegistered] = useState(null)

  const products = data.products.filter((product) => !product.isArchived && product.variants.some((variant) => variant.isActive))
  const needle = clean(query).toLocaleLowerCase('es')
  const matches = needle ? products.filter((product) => product.name.toLocaleLowerCase('es').includes(needle)
    || product.brand.toLocaleLowerCase('es').includes(needle)
    || product.variants.some((variant) => variant.sku.toLocaleLowerCase('es').includes(needle) || variant.barcode === clean(query))).slice(0, 8) : []
  const variantById = useMemo(() => {
    const map = new Map()
    data.products.forEach((product) => product.variants.forEach((variant) => map.set(variant.id, { product, variant })))
    return map
  }, [data.products])

  const otherExpenses = otherExpenseItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0)
  const extraCosts = (Number(transportCost) || 0) + otherExpenses
  const filled = lines.filter((line) => Number(line.quantity) > 0)
  const purchaseCost = filled.reduce((sum, line) => sum + Number(line.quantity) * (Number(line.unitCost) || 0), 0)
  const units = filled.reduce((sum, line) => sum + Number(line.quantity), 0)
  const totalInvestment = purchaseCost + extraCosts
  const landed = calculateLandedCosts(lines, extraCosts)
  const groups = []
  lines.forEach((line, index) => {
    const product = variantById.get(line.variantId)?.product
    let group = groups.find((item) => item.product.id === product?.id)
    if (!group && product) { group = { product, lines: [] }; groups.push(group) }
    group?.lines.push({ ...line, index })
  })

  function addProduct(product) {
    setLines((current) => {
      const existing = new Set(current.map((line) => line.variantId))
      const added = product.variants.filter((variant) => variant.isActive && !existing.has(variant.id))
        .map((variant) => ({ id: crypto.randomUUID(), variantId: variant.id, quantity: '', unitCost: '', expiresOn: '', used: 0 }))
      return [...current, ...added].slice(0, MAX_LINES)
    })
    setQuery('')
    setMessage('')
  }
  // Escanear: suma una unidad a la variante (o la agrega con 1).
  function addByBarcode(code) {
    const product = products.find((item) => item.variants.some((variant) => variant.isActive && variant.barcode === code))
    const variant = product?.variants.find((item) => item.isActive && item.barcode === code)
    if (!variant) { setMessage(`No hay un producto con el código ${code}. Créalo o agrégale ese código en Productos.`); return }
    setLines((current) => current.some((line) => line.variantId === variant.id)
      ? current.map((line) => line.variantId === variant.id ? { ...line, quantity: String((Number(line.quantity) || 0) + 1) } : line)
      : [...current, { id: crypto.randomUUID(), variantId: variant.id, quantity: '1', unitCost: '', expiresOn: '', used: 0 }].slice(0, MAX_LINES))
    setMessage('')
  }
  const updateLine = (id, field, value) => { setLines((current) => current.map((line) => line.id === id ? { ...line, [field]: value } : line)); setMessage('') }
  const removeLine = (id) => setLines((current) => current.filter((line) => line.id !== id || line.used > 0))
  const removeProduct = (productId) => setLines((current) => current.filter((line) => line.used > 0 || variantById.get(line.variantId)?.product.id !== productId))
  const applyBulk = (productId) => {
    const values = bulk[productId] ?? {}
    setLines((current) => current.map((line) => variantById.get(line.variantId)?.product.id === productId ? {
      ...line,
      ...(values.quantity ? { quantity: values.quantity } : {}),
      ...(values.unitCost ? { unitCost: values.unitCost } : {}),
    } : line))
  }
  const updateOther = (id, field, value) => setOtherExpenseItems((current) => current.map((item) => item.id === id ? { ...item, [field]: value } : item))

  async function submit(event) {
    event.preventDefault()
    if (!purchaseDate) return setMessage('Selecciona la fecha de compra.')
    if (filled.length === 0) return setMessage('Agrega al menos un producto con cantidad.')
    for (const line of filled) {
      const quantity = Number(line.quantity)
      const unitCost = Number(line.unitCost)
      const label = variantById.get(line.variantId)
      if (!Number.isInteger(quantity) || quantity < 1) return setMessage(`La cantidad de ${label?.product.name ?? 'un producto'} debe ser un número entero.`)
      if (line.unitCost === '' || !Number.isFinite(unitCost) || unitCost < 0) return setMessage(`Escribe el costo unitario de ${label?.product.name ?? 'cada producto'} · ${variantLabel(label?.variant)}.`)
    }
    const short = lines.find((line) => line.used > 0 && !(Number(line.quantity) >= line.used))
    if (short) {
      const label = variantById.get(short.variantId)
      return setMessage(`De ${label?.product.name ?? 'un producto'} · ${variantLabel(label?.variant)} ya se vendieron o dañaron ${short.used}; la cantidad no puede ser menor.`)
    }
    if (purchaseCost <= 0) return setMessage('El costo total de la compra debe ser mayor que cero.')
    const items = []
    for (const item of otherExpenseItems) {
      const concept = clean(item.concept)
      const amount = Number(item.amount)
      if (!concept || concept.length > 160 || !Number.isFinite(amount) || amount <= 0) return setMessage('Cada otro gasto necesita un concepto y un monto mayor que cero.')
      items.push({ concept, amount })
    }
    if ((Number(targetProfitAmount) || 0) < 0) return setMessage('La ganancia deseada no puede ser negativa.')
    setIsSaving(true)
    const values = {
      purchaseDate,
      transportCost: Number(transportCost) || 0,
      targetProfitAmount: Number(targetProfitAmount) || 0,
      lines: filled.map((line) => ({ variantId: line.variantId, quantity: Number(line.quantity), unitCost: Number(line.unitCost), expiresOn: line.expiresOn || null })),
      otherExpenseItems: items,
    }
    try {
      if (isEdit) {
        await updateProductPurchase(bale.id, { ...values, notes: bale.notes })
        navigate(`/pacas?paca=${bale.id}`, { replace: true })
        return
      }
      const created = await registerProductPurchase(values)
      setRegistered({ code: created?.code ?? '', units, totalInvestment, products: groups.length })
    } catch (error) {
      setMessage(friendlyErrorMessage(error, isEdit ? `No fue posible corregir ${terms.purchaseSingularLower}.` : `No fue posible registrar ${terms.purchaseSingularLower}.`))
    } finally {
      setIsSaving(false)
    }
  }

  if (registered) {
    return (
      <section className="mx-auto max-w-xl rounded-3xl bg-cs-surface p-5 text-center shadow-cs-card sm:p-7">
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-cs-success-soft text-cs-success"><CircleCheck aria-hidden="true" size={28} /></span>
        <p className="mt-4 text-sm font-bold text-cs-success">Registro completado</p>
        <h2 className="mt-1 text-2xl font-extrabold">{registered.code}</h2>
        <p className="mt-2 text-[15px] text-cs-muted">{registered.units} {registered.units === 1 ? 'unidad' : 'unidades'} de {registered.products} {registered.products === 1 ? 'producto' : 'productos'}.</p>
        <p className="mt-4 rounded-2xl bg-cs-sunken p-3 text-left"><span className="block text-xs text-cs-muted">Inversión</span><b className="text-lg tabular-nums">{formatCurrency(registered.totalInvestment)}</b></p>
        <div className="mt-6 grid gap-2 sm:grid-cols-2">
          <button type="button" onClick={() => { setRegistered(null); setLines([]); setOtherExpenseItems([]); setTransportCost('0') }} className="auth-primary min-h-[3.25rem] rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover">Registrar otra</button>
          <Link to="/pacas" className="summary-card inline-flex min-h-[3.25rem] items-center justify-center rounded-2xl px-5 text-[15px] font-bold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft">Ver {terms.purchasePluralLower}</Link>
        </div>
      </section>
    )
  }

  return (
    <form className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,22rem)] lg:gap-6" onSubmit={submit}>
      <div className="min-w-0 space-y-4">
        <Card title={isEdit ? 'Productos de la compra' : '¿Qué compraste?'} action={<Link to="/productos/nuevo?volver=compra" className="summary-card inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-2xl bg-cs-accent-soft px-3 text-[13px] font-bold text-cs-on-accent-soft"><Plus aria-hidden="true" size={16} strokeWidth={2.6} />Crear producto</Link>}>
          <div className="flex gap-2">
            <label className="flex min-h-[3.25rem] min-w-0 flex-1 items-center gap-2 rounded-2xl bg-cs-surface px-4 ring-1 ring-cs-line-strong focus-within:ring-2 focus-within:ring-cs-focus">
              <Search aria-hidden="true" className="shrink-0 text-cs-muted" size={19} />
              <span className="sr-only">Buscar producto</span>
              <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Nombre, marca o código" className="min-h-11 min-w-0 flex-1 self-stretch bg-transparent text-[15px] font-medium outline-none placeholder:text-cs-muted" />
            </label>
            <BarcodeScanButton compact label="Escanear producto comprado" onCode={addByBarcode} />
          </div>
          {needle && (
            <ul className="mt-2 overflow-hidden rounded-2xl ring-1 ring-cs-line" aria-label="Productos encontrados">
              {matches.map((product) => (
                <li key={product.id} className="border-b border-cs-line last:border-0">
                  <button type="button" onClick={() => addProduct(product)} className="summary-card flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-left hover:bg-cs-sunken">
                    <span className="min-w-0"><b className="block truncate text-[15px]">{product.name}</b><span className="text-[13px] text-cs-muted">{product.variants.filter((variant) => variant.isActive).length} variantes</span></span>
                    <Plus aria-hidden="true" className="shrink-0 text-cs-accent" size={18} />
                  </button>
                </li>
              ))}
              {matches.length === 0 && <li className="px-4 py-3 text-sm text-cs-muted">No hay productos con ese nombre. <Link to="/productos/nuevo?volver=compra" className="font-bold text-cs-accent">Crear producto</Link></li>}
            </ul>
          )}
          {!needle && products.length === 0 && !isLoading && <p className="mt-3 text-[13px] text-cs-muted">Aún no tienes productos. Crea uno con sus tallas, colores u otras características.</p>}

          <div className="mt-4 space-y-3">
            {groups.map(({ product, lines: productLines }) => (
              <article key={product.id} className="space-y-3 rounded-3xl bg-cs-sunken/60 p-3 sm:p-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="min-w-0 truncate text-[15px] font-extrabold">{product.name}</h3>
                  {productLines.every((line) => !(line.used > 0)) && <button type="button" onClick={() => removeProduct(product.id)} aria-label={`Quitar ${product.name}`} className="summary-card grid size-11 shrink-0 place-items-center rounded-full text-cs-danger hover:bg-cs-danger-soft"><Trash2 aria-hidden="true" size={18} /></button>}
                </div>
                {productLines.length > 1 && (
                  <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-end gap-2 rounded-2xl bg-cs-surface p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                    <Field label="Misma cantidad"><input type="number" min="1" inputMode="numeric" value={bulk[product.id]?.quantity ?? ''} onChange={(event) => setBulk({ ...bulk, [product.id]: { ...bulk[product.id], quantity: event.target.value } })} className="auth-input" /></Field>
                    <MoneyField label="Mismo costo" value={bulk[product.id]?.unitCost ?? ''} onChange={(value) => setBulk({ ...bulk, [product.id]: { ...bulk[product.id], unitCost: value } })} />
                    <button type="button" onClick={() => applyBulk(product.id)} className="summary-card col-span-2 min-h-11 rounded-2xl bg-cs-accent-soft px-3 text-[13px] font-bold text-cs-on-accent-soft sm:col-span-1">Aplicar a todas</button>
                  </div>
                )}
                <ul className="space-y-2">
                  {productLines.map((line) => {
                    const variant = variantById.get(line.variantId)?.variant
                    const label = variantLabel(variant)
                    return (
                      <li key={line.id} className="rounded-2xl bg-cs-surface p-3">
                        <div className="flex items-center justify-between gap-2">
                          <b className="min-w-0 truncate text-sm">{label}</b>
                          {line.used > 0
                            ? <span className="flex min-h-11 shrink-0 items-center text-[13px] font-semibold text-cs-muted">Vendidas o dañadas: {line.used}</span>
                            : <button type="button" onClick={() => removeLine(line.id)} aria-label={`Quitar ${product.name} ${label}`} className="summary-card grid size-11 shrink-0 place-items-center rounded-full text-cs-muted hover:bg-cs-danger-soft hover:text-cs-danger"><Trash2 aria-hidden="true" size={16} /></button>}
                        </div>
                        <div className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] gap-2">
                          <Field label="Cantidad"><input aria-label={`Cantidad de ${label}`} type="number" min={Math.max(1, line.used ?? 0)} step="1" inputMode="numeric" value={line.quantity} onChange={(event) => updateLine(line.id, 'quantity', event.target.value)} className="auth-input text-[17px] font-extrabold" /></Field>
                          <MoneyField label="Costo unitario" ariaLabel={`Costo unitario de ${label}`} value={line.unitCost} onChange={(value) => updateLine(line.id, 'unitCost', value)} />
                        </div>
                        <ExpiryField line={line} label={label} onChange={(value) => updateLine(line.id, 'expiresOn', value)} />
                        {Number(line.quantity) > 0 && Number(line.unitCost) >= 0 && line.unitCost !== '' && <p className="mt-2 text-right text-[13px] text-cs-muted">Con gastos: <b className="text-cs-ink tabular-nums">{formatCurrency(landed[line.index])}</b> c/u</p>}
                      </li>
                    )
                  })}
                </ul>
              </article>
            ))}
          </div>
        </Card>

        <Card title="Fecha y gastos">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Fecha de compra"><input type="date" required value={purchaseDate} onChange={(event) => setPurchaseDate(event.target.value)} className="auth-input" /></Field>
            <MoneyField label="Transporte" value={transportCost} onChange={setTransportCost} />
          </div>
          <div className="mt-4 rounded-2xl bg-cs-sunken p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold">Otros gastos de la compra</h3>
              <button type="button" onClick={() => setOtherExpenseItems((current) => [...current, { id: crypto.randomUUID(), concept: '', amount: '' }])} className="summary-card inline-flex min-h-11 items-center gap-1.5 rounded-2xl bg-cs-surface px-3 text-[13px] font-bold text-cs-accent ring-1 ring-cs-line"><Plus aria-hidden="true" size={15} />Agregar otro gasto</button>
            </div>
            {otherExpenseItems.length > 0 && (
              <div className="mt-3 space-y-3">
                {otherExpenseItems.map((item, index) => (
                  <div key={item.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_11rem_auto]">
                    <div className="col-span-2 sm:col-span-1"><Field label={`Concepto de otro gasto ${index + 1}`}><input maxLength="160" value={item.concept} onChange={(event) => updateOther(item.id, 'concept', event.target.value)} placeholder="Ej. Empaque o carga" className="auth-input" /></Field></div>
                    <MoneyField label={`Monto de otro gasto ${index + 1}`} required value={item.amount} onChange={(value) => updateOther(item.id, 'amount', value)} />
                    <button type="button" onClick={() => setOtherExpenseItems((current) => current.filter((other) => other.id !== item.id))} aria-label={`Quitar otro gasto ${index + 1}`} className="summary-card mb-1 grid size-11 place-items-center rounded-full text-cs-danger hover:bg-cs-danger-soft"><Trash2 aria-hidden="true" size={18} /></button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="mt-3"><MoneyField label={`Ganancia deseada para ${terms.purchaseSingularLower}`} value={targetProfitAmount} onChange={setTargetProfitAmount} /></div>
        </Card>
      </div>

      <aside className="rounded-3xl bg-cs-surface p-5 shadow-cs-card lg:sticky lg:top-6">
        <h2 className="text-[17px] font-bold">Resumen</h2>
        <div className="mt-3 rounded-2xl bg-cs-panel p-4 text-white">
          <p className="text-xs font-bold uppercase tracking-[0.06em] text-cs-on-panel-muted">Inversión total</p>
          <p className="mt-1 text-[2rem] font-extrabold leading-9 tabular-nums">{formatCurrency(totalInvestment)}</p>
          <p className="mt-1 text-[13px] text-cs-on-panel-muted">{units} {units === 1 ? 'unidad' : 'unidades'} · {groups.length} {groups.length === 1 ? 'producto' : 'productos'}</p>
        </div>
        <dl className="mt-3 space-y-2 text-[15px]">
          <SummaryRow label="Costo de productos" value={formatCurrency(purchaseCost)} />
          <SummaryRow label="Transporte y otros gastos" value={formatCurrency(extraCosts)} />
        </dl>
        {filled.length > 0 && (
          <ul className="mt-3 space-y-1.5 border-t border-cs-line pt-3 text-[13px]" aria-label="Costo por unidad con gastos">
            {lines.map((line, index) => {
              if (!(Number(line.quantity) > 0)) return null
              const info = variantById.get(line.variantId)
              return <li key={line.id} className="flex justify-between gap-3"><span className="min-w-0 truncate text-cs-muted">{info?.product.name} · {variantLabel(info?.variant)}</span><b className="shrink-0 tabular-nums">{formatCurrency(landed[index])}</b></li>
            })}
          </ul>
        )}
        {message && <p role="alert" className="mt-3 rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger">{message}</p>}
        <StickySubmit totalLabel="Inversión" total={formatCurrency(totalInvestment)}>
          <button type="submit" disabled={isSaving || isLoading} className="auth-primary ml-auto inline-flex min-h-[3.25rem] flex-1 items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-60 lg:w-full">
            {isSaving && <LoaderCircle aria-hidden="true" className="animate-spin" size={18} />}{isSaving ? 'Guardando…' : isEdit ? 'Guardar cambios' : `Registrar ${terms.purchaseSingularLower}`}
          </button>
        </StickySubmit>
      </aside>
    </form>
  )
}

// Vencimiento opcional del renglón: oculto hasta que se pide.
function ExpiryField({ line, label, onChange }) {
  const [open, setOpen] = useState(Boolean(line.expiresOn))
  if (!open) {
    return <button type="button" onClick={() => setOpen(true)} className="summary-card mt-1 inline-flex min-h-11 items-center gap-1.5 rounded-xl text-[13px] font-bold text-cs-accent"><CalendarClock aria-hidden="true" size={16} />Agregar vencimiento</button>
  }
  return (
    <div className="mt-2 flex items-end gap-2">
      <div className="min-w-0 flex-1"><Field label="Vence"><input aria-label={`Vencimiento de ${label}`} type="date" value={line.expiresOn} onChange={(event) => onChange(event.target.value)} className="auth-input" /></Field></div>
      <button type="button" onClick={() => { onChange(''); setOpen(false) }} className="summary-card min-h-12 shrink-0 rounded-2xl px-3 text-[13px] font-bold text-cs-muted hover:bg-cs-sunken">Sin fecha</button>
    </div>
  )
}
