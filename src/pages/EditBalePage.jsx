import { useEffect, useState } from 'react'
import { Archive, CircleAlert, LoaderCircle, Plus, RotateCcw, Save, Trash2 } from 'lucide-react'
import { useNavigate, useParams } from 'react-router-dom'
import EmptyState from '../components/common/EmptyState'
import LoadNotice from '../components/common/LoadNotice'
import PageHeader from '../components/common/PageHeader'
import ProductPurchaseForm from '../components/purchases/ProductPurchaseForm'
import { Card, Field, MoneyField, StickySubmit, SummaryRow } from '../components/sales/SaleFormParts'
import { usePacaData } from '../context/PacaDataContext'
import { useFieldError } from '../hooks/useFieldError'
import { usePurchase, useSavePurchase } from '../hooks/usePurchases'
import { formatCurrency } from '../utils/currency'
import { inventoryPricingLevels as pricingLevels } from '../utils/pricing'
import { getBusinessTerms } from '../utils/businessProfile'
import { getTotalInvestment } from '../utils/calculations'
import { friendlyErrorMessage } from '../utils/errorMessages'

const clean = (value) => value.trim().replace(/\s+/g, ' ')
const blankOtherExpense = (amount = '') => ({ id: crypto.randomUUID(), concept: '', amount: amount === '' ? '' : String(amount) })

export default function EditBalePage() {
  const { baleId } = useParams()
  const navigate = useNavigate()
  const { data } = usePacaData()
  const { bale, inventory, otherExpenseItems: storedOtherExpenses, isLoading, error, refetch } = usePurchase(baleId, { fresh: true })
  const { updateBale, archiveBale } = useSavePurchase()
  const terms = getBusinessTerms(data.businessProfile)
  const [form, setForm] = useState(null)
  const [isSaving, setIsSaving] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const { message, fail, clear, fieldProps, textFor } = useFieldError({ paused: isSaving })
  const setMessage = (text, field) => text ? fail(text, field) : clear()

  useEffect(() => {
    if (bale && !form) {
      const hasBreakdown = storedOtherExpenses.length > 0 || bale.otherExpenses === 0
      setForm({
        purchaseDate: bale.purchaseDate,
        purchaseCost: bale.purchaseCost,
        transportCost: bale.acquisitionTransport,
        targetProfitAmount: bale.targetProfitAmount,
        notes: bale.notes,
        otherExpenseMode: hasBreakdown ? 'detailed' : 'legacy',
        otherExpenseItems: storedOtherExpenses.map((item) => ({ id: item.id, concept: item.concept, amount: String(item.amount) })),
        inventoryLines: inventory.map((item) => ({
          id: item.id,
          categoryName: item.categoryName,
          receivedPieces: item.receivedPieces,
          soldPieces: item.soldPieces,
          damagedPieces: item.damagedPieces,
          minimumPieces: item.soldPieces + item.damagedPieces,
          priceLevel: item.priceLevel,
          customRecommendedPrice: item.customRecommendedPrice || '',
        })),
      })
    }
  }, [bale, form, inventory, storedOtherExpenses])

  function update(field, value) {
    setForm((current) => ({ ...current, [field]: value }))
    setMessage('')
  }

  function updateInventory(id, field, value) {
    setForm((current) => ({
      ...current,
      inventoryLines: current.inventoryLines.map((line) => line.id === id
        ? { ...line, [field]: value, ...(field === 'priceLevel' && value !== 'custom' ? { customRecommendedPrice: '' } : {}) }
        : line),
    }))
    setMessage('')
  }

  function startBreakdown() {
    setForm((current) => ({
      ...current,
      otherExpenseMode: 'detailed',
      otherExpenseItems: [blankOtherExpense(bale.otherExpenses)],
    }))
    setMessage('')
  }

  function addOtherExpense() {
    setForm((current) => ({ ...current, otherExpenseItems: [...current.otherExpenseItems, blankOtherExpense()] }))
    setMessage('')
  }

  function updateOtherExpense(id, field, value) {
    setForm((current) => ({
      ...current,
      otherExpenseItems: current.otherExpenseItems.map((item) => item.id === id ? { ...item, [field]: value } : item),
    }))
    setMessage('')
  }

  function removeOtherExpense(id) {
    setForm((current) => ({ ...current, otherExpenseItems: current.otherExpenseItems.filter((item) => item.id !== id) }))
    setMessage('')
  }

  async function submit(event) {
    event.preventDefault()
    if (bale.isArchived) return setMessage(`Reactiva esta ${terms.purchaseSingularLower} antes de corregir sus datos.`)

    let otherExpenseItems = null
    if (form.otherExpenseMode === 'detailed') {
      otherExpenseItems = []
      for (const [index, item] of form.otherExpenseItems.entries()) {
        const concept = clean(item.concept)
        const amount = Number(item.amount)
        if (!concept || concept.length > 160 || !Number.isFinite(amount) || amount <= 0) {
          return setMessage('Cada otro gasto necesita un concepto y un monto mayor que cero.', `otherExpenseItems[${index}].${concept ? 'amount' : 'concept'}`)
        }
        otherExpenseItems.push({ concept, amount })
      }
    }

    const values = {
      ...form,
      purchaseCost: Number(form.purchaseCost),
      transportCost: Number(form.transportCost) || 0,
      targetProfitAmount: Number(form.targetProfitAmount) || 0,
      otherExpenseItems,
      inventoryLines: form.inventoryLines.map((line) => ({ ...line, receivedPieces: Number(line.receivedPieces) })),
    }
    if (!values.purchaseDate || values.purchaseCost <= 0) return setMessage('Revisa la fecha y el costo de compra.', values.purchaseDate ? 'purchaseCost' : 'purchaseDate')
    if (values.targetProfitAmount < 0) return setMessage('La ganancia deseada no puede ser negativa.', 'targetProfitAmount')
    const lowLine = values.inventoryLines.findIndex((line) => !Number.isInteger(line.receivedPieces) || line.receivedPieces < line.minimumPieces)
    if (lowLine >= 0) return setMessage('Una cantidad no puede quedar por debajo de lo ya vendido o dañado.', `inventoryLines[${lowLine}].receivedPieces`)
    const unpriced = values.inventoryLines.findIndex((line) => line.priceLevel === 'custom' && !(Number(line.customRecommendedPrice) > 0))
    if (unpriced >= 0) return setMessage('Escribe el precio personalizado de cada categoría marcada como personalizada.', `inventoryLines[${unpriced}].customRecommendedPrice`)

    setIsSaving(true)
    try {
      await updateBale(baleId, values)
      navigate(`/pacas?paca=${encodeURIComponent(baleId)}`, { replace: true })
    } catch (error) {
      setMessage(friendlyErrorMessage(error, `No fue posible editar la ${terms.purchaseSingularLower}.`), error.field)
    } finally {
      setIsSaving(false)
    }
  }

  async function changeArchive() {
    const prompt = bale.isArchived
      ? `¿Reactivar ${bale.code}? Su inventario volverá a estar disponible.`
      : `¿Archivar ${bale.code}? No se borrarán ventas ni pagos. Su inventario dejará de estar disponible.`
    if (!window.confirm(prompt)) return
    setIsDeleting(true)
    setMessage('')
    try {
      await archiveBale(baleId, !bale.isArchived)
      navigate('/pacas', { replace: true })
    } catch (error) {
      setMessage(friendlyErrorMessage(error, `No fue posible cambiar el estado de archivo de la ${terms.purchaseSingularLower}.`))
    } finally {
      setIsDeleting(false)
    }
  }

  if (error && !form) return <div className="min-h-full bg-cs-canvas"><PageHeader title={`Editar ${terms.purchaseSingularLower}`} backTo="/pacas" /><div className="page-content py-4"><LoadNotice error={error} onRetry={refetch} /></div></div>
  if (bale?.purchaseMode === 'units') return <div className="min-h-full bg-cs-canvas text-cs-ink"><PageHeader eyebrow={bale.code} title={`Editar ${terms.purchaseSingularLower}`} backTo={`/pacas?paca=${bale.id}`} /><div className="page-content pb-[calc(6.5rem+env(safe-area-inset-bottom))] pt-3 lg:pb-8">{bale.isArchived ? <EmptyState icon={CircleAlert} title={`${terms.purchaseSingular} en archivo`} description="Reactívala antes de corregirla." /> : <ProductPurchaseForm key={bale.id} terms={terms} bale={bale} inventory={inventory} storedOtherExpenses={storedOtherExpenses} />}</div></div>
  if (!bale && !isLoading) return <div className="min-h-full bg-cs-canvas"><PageHeader title={`${terms.purchaseSingular} no encontrada`} backTo="/pacas" /><div className="page-content py-4"><EmptyState icon={CircleAlert} title="Este registro no está disponible" description="Puede no pertenecer a esta cuenta." /></div></div>
  if (!form || !bale) return <div className="min-h-full bg-cs-canvas"><PageHeader title={`Cargando ${terms.purchaseSingularLower}…`} backTo="/pacas" /></div>

  const detailedTotal = form.otherExpenseItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0)
  const otherExpensesNow = form.otherExpenseMode === 'detailed' ? detailedTotal : Number(bale.otherExpenses) || 0
  const investmentBefore = getTotalInvestment(bale)
  const investmentNow = (Number(form.purchaseCost) || 0) + (Number(form.transportCost) || 0) + otherExpensesNow
  const investmentChange = investmentNow - investmentBefore
  const receivedBefore = inventory.reduce((sum, item) => sum + (Number(item.receivedPieces) || 0), 0)
  const receivedNow = form.inventoryLines.reduce((sum, line) => sum + (Number(line.receivedPieces) || 0), 0)
  const backTo = `/pacas?paca=${encodeURIComponent(baleId)}`

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title={`Editar ${bale.code}`} backTo={backTo} />
      <div className="page-content pb-[calc(6.5rem+env(safe-area-inset-bottom))] pt-3 lg:pb-8">
        {bale.isArchived && <p className="mb-4 rounded-2xl bg-cs-sunken p-4 text-[15px] text-cs-muted">Esta {terms.purchaseSingularLower} está archivada. Reactívala para corregir sus datos.</p>}
        <form className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,22rem)] lg:gap-6" onSubmit={submit}>
          <div className="min-w-0 space-y-4">
            <Card title="¿Cuánto te costó?">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Fecha de compra" error={textFor('purchaseDate')}><input {...fieldProps('purchaseDate')} type="date" required value={form.purchaseDate} onChange={(event) => update('purchaseDate', event.target.value)} className="auth-input" /></Field>
                <MoneyField inputProps={fieldProps('purchaseCost')} error={textFor('purchaseCost')} label="Costo de compra" required value={form.purchaseCost} onChange={(value) => update('purchaseCost', value)} />
                <MoneyField inputProps={fieldProps('transportCost')} error={textFor('transportCost')} label="Transporte" value={form.transportCost} onChange={(value) => update('transportCost', value)} />
              </div>
              <div className="mt-4 rounded-2xl bg-cs-sunken p-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold">Otros gastos de la compra</h3>
                  {form.otherExpenseMode === 'detailed' && <button type="button" onClick={addOtherExpense} className="summary-card inline-flex min-h-11 items-center gap-1.5 rounded-2xl bg-cs-surface px-3 text-[13px] font-bold text-cs-accent ring-1 ring-cs-line"><Plus aria-hidden="true" size={15} />Agregar otro gasto</button>}
                </div>
                {form.otherExpenseMode === 'legacy' ? (
                  <div className="mt-3 rounded-2xl bg-cs-surface p-3 text-[15px] leading-6">
                    <p><b className="tabular-nums">{formatCurrency(bale.otherExpenses)}</b> es un total que se guardó sin detalle.</p>
                    <p className="mt-1 text-[13px] leading-5 text-cs-muted">No sabemos en qué se gastó. Puedes dejarlo así o desglosarlo con lo que realmente pagaste.</p>
                    <button type="button" onClick={startBreakdown} className="summary-card mt-3 inline-flex min-h-11 items-center rounded-2xl px-4 text-[13px] font-bold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft">Desglosar este total</button>
                  </div>
                ) : null}
                {form.otherExpenseMode === 'detailed' && storedOtherExpenses.length === 0 && Number(bale.otherExpenses) > 0 && <p className="mt-2 text-[13px] leading-5 text-cs-muted">Se copió el total anterior para ayudarte. Escribe en qué se gastó antes de guardar.</p>}
                {form.otherExpenseMode === 'legacy' ? null : form.otherExpenseItems.length === 0 ? <p className="mt-2 text-[13px] text-cs-muted">No hay otros gastos en esta {terms.purchaseSingularLower}.</p> : (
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
                {form.otherExpenseMode === 'detailed' && detailedTotal > 0 && <p className="mt-3 text-right text-[13px] text-cs-muted">Total de otros gastos <b className="text-cs-ink tabular-nums">{formatCurrency(detailedTotal)}</b></p>}
              </div>
            </Card>

            <Card title="¿Qué compraste?">
              <p className="-mt-1 mb-3 text-[13px] leading-5 text-cs-muted">Puedes corregir cantidades y precios. Una cantidad no puede quedar por debajo de lo ya vendido o dañado.</p>
              <div className="space-y-3">
                {form.inventoryLines.map((line, index) => (
                  <article key={line.id} className="space-y-3 rounded-3xl bg-cs-sunken/60 p-3 sm:p-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <h3 className="text-[15px] font-extrabold">{line.categoryName}</h3>
                      <p className="text-[13px] text-cs-muted">{line.soldPieces} vendidas · {line.damagedPieces} dañadas</p>
                    </div>
                    <div className="grid items-end gap-3 sm:grid-cols-2">
                      <Field label="Cantidad recibida" error={textFor(`inventoryLines[${index}].receivedPieces`)}><input {...fieldProps(`inventoryLines[${index}].receivedPieces`)} type="number" inputMode="numeric" min={line.minimumPieces} step="1" value={line.receivedPieces} onChange={(event) => updateInventory(line.id, 'receivedPieces', event.target.value)} className="auth-input text-[17px] font-extrabold" /></Field>
                      <Field label="Nivel de precio"><select value={line.priceLevel} onChange={(event) => updateInventory(line.id, 'priceLevel', event.target.value)} className="auth-input">{pricingLevels.map((level) => <option key={level.id} value={level.id}>{level.label}</option>)}</select></Field>
                      {line.priceLevel === 'custom' && <MoneyField inputProps={fieldProps(`inventoryLines[${index}].customRecommendedPrice`)} error={textFor(`inventoryLines[${index}].customRecommendedPrice`)} label="Precio personalizado" required value={line.customRecommendedPrice} onChange={(value) => updateInventory(line.id, 'customRecommendedPrice', value)} />}
                    </div>
                    {line.minimumPieces > 0 && <p className="text-[13px] text-cs-muted">Mínimo permitido: <b className="text-cs-ink tabular-nums">{line.minimumPieces}</b></p>}
                  </article>
                ))}
              </div>
            </Card>

            <Card title="¿Cuánto quieres ganar?">
              <MoneyField inputProps={fieldProps('targetProfitAmount')} error={textFor('targetProfitAmount')} label={`Ganancia deseada para toda la ${terms.purchaseSingularLower}`} required value={form.targetProfitAmount} onChange={(value) => update('targetProfitAmount', value)} />
              <div className="mt-4"><Field label="Notas"><textarea rows="3" maxLength="1000" value={form.notes} onChange={(event) => update('notes', event.target.value)} className="auth-input min-h-24 resize-y py-3" /></Field></div>
            </Card>

          </div>

          <aside className="rounded-3xl bg-cs-surface p-5 shadow-cs-card lg:sticky lg:top-6">
            <h2 className="text-[17px] font-bold">Resumen</h2>
            <div className="mt-3 rounded-2xl bg-cs-panel p-4 text-white">
              <p className="text-xs font-bold uppercase tracking-[0.06em] text-cs-on-panel-muted">Inversión total</p>
              <p className="mt-1 text-[2rem] font-extrabold leading-9 tabular-nums">{formatCurrency(investmentNow)}</p>
              <p className="mt-1 text-[13px] text-cs-on-panel-muted">{investmentChange === 0 ? 'Sin cambios' : `Antes ${formatCurrency(investmentBefore)}`}</p>
            </div>
            <dl className="mt-3 space-y-2 text-[15px]">
              <SummaryRow label="Cambio en la inversión" value={investmentChange === 0 ? '—' : `${investmentChange > 0 ? '+' : '−'}${formatCurrency(Math.abs(investmentChange))}`} />
              <SummaryRow label="Cantidad recibida" value={receivedNow === receivedBefore ? receivedNow : `${receivedBefore} → ${receivedNow}`} />
              <SummaryRow label="Ganancia deseada" value={formatCurrency(Number(form.targetProfitAmount) || 0)} />
            </dl>
            {message && <p role="alert" className="mt-3 rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger">{message}</p>}
            <StickySubmit totalLabel="Inversión" total={formatCurrency(investmentNow)}>
              <button type="submit" disabled={isSaving || isDeleting || bale.isArchived} className="auth-primary ml-auto inline-flex min-h-[3.25rem] flex-1 items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-60 lg:w-full">
                {isSaving ? <LoaderCircle aria-hidden="true" className="animate-spin" size={18} /> : <Save aria-hidden="true" size={18} />}{isSaving ? 'Guardando…' : 'Guardar cambios'}
              </button>
            </StickySubmit>
          </aside>
            <section className="min-w-0 rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5 lg:col-start-1">
              <h2 className="text-[17px] font-bold">{bale.isArchived ? `Reactivar ${terms.purchaseSingularLower}` : `Archivar ${terms.purchaseSingularLower}`}</h2>
              <p className="mt-1 text-[13px] leading-5 text-cs-muted">{bale.isArchived ? 'Su inventario volverá a estar disponible para vender.' : 'No se borran ventas ni pagos. Su inventario deja de estar disponible para vender.'}</p>
              <button type="button" disabled={isDeleting || isSaving} onClick={changeArchive} className="summary-card mt-3 inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl px-4 text-[13px] font-bold text-cs-danger ring-1 ring-cs-line hover:bg-cs-danger-soft disabled:opacity-50">{bale.isArchived ? <RotateCcw aria-hidden="true" size={16} /> : <Archive aria-hidden="true" size={16} />}{isDeleting ? 'Procesando…' : bale.isArchived ? `Reactivar ${terms.purchaseSingularLower}` : `Archivar ${terms.purchaseSingularLower}`}</button>
            </section>
        </form>
      </div>
    </div>
  )
}
