import { useEffect, useState } from 'react'
import { CircleCheck, LoaderCircle } from 'lucide-react'
import LoadMore from '../components/common/LoadMore'
import LoadNotice from '../components/common/LoadNotice'
import PageHeader from '../components/common/PageHeader'
import { Card, Field, QuantityStepper, Segmented } from '../components/sales/SaleFormParts'
import { usePacaData } from '../context/PacaDataContext'
import { useInventoryData } from '../hooks/useInventoryData'
import { useDamages } from '../hooks/useRecords'
import { getBusinessTerms, inventoryQuantityLabel } from '../utils/businessProfile'
import { friendlyErrorMessage } from '../utils/errorMessages'

function DamagedProductsPage() {
  const { data } = usePacaData()
  const { baleInventory } = useInventoryData()
  const terms = getBusinessTerms(data.businessProfile)
  const [view, setView] = useState('current')
  const { damagedProducts, total: damagedTotal, registerDamage, list } = useDamages(view === 'archived')
  const availableInventory = baleInventory.filter((inventory) => inventory.isActive !== false && inventory.availablePieces > 0)
  const [inventoryId, setInventoryId] = useState(availableInventory[0]?.id ?? '')
  const [quantity, setQuantity] = useState(1)
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [saving, setSaving] = useState(false)
  const selected = availableInventory.find((inventory) => inventory.id === inventoryId)

  useEffect(() => {
    if (!availableInventory.some((inventory) => inventory.id === inventoryId)) setInventoryId(availableInventory[0]?.id ?? '')
  }, [availableInventory, inventoryId])

  async function handleSubmit(event) {
    event.preventDefault()
    const amount = Number(quantity)
    if (!inventoryId || !Number.isInteger(amount) || amount < 1 || !reason.trim()) return setError(`Elige de dónde sale, la cantidad y el motivo.`)
    if (selected && amount > selected.availablePieces) return setError(`Solo hay ${selected.availablePieces} disponibles en ${selected.baleCode}.`)
    setSaving(true)
    setError('')
    setSaved('')
    try {
      await registerDamage({ baleInventoryId: inventoryId, quantity: amount, reason: reason.trim() })
      setSaved(`Se descontaron ${amount} ${inventoryQuantityLabel(amount, terms)} del inventario.`)
      setQuantity(1)
      setReason('')
    } catch (submitError) {
      setError(friendlyErrorMessage(submitError, 'No fue posible registrar el daño.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Productos dañados" backTo="/mas" />
      <div className="page-content grid items-start gap-4 pb-5 pt-3 md:pb-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-6">
        <form onSubmit={handleSubmit} noValidate>
          <Card title="Registrar un daño">
            <p className="-mt-1 mb-3 text-[13px] leading-5 text-cs-muted">Para lo que encontraste dañado después de registrar la {terms.purchaseSingularLower}. Se descuenta del inventario para vender.</p>
            {availableInventory.length === 0 ? (
              <p className="rounded-2xl bg-cs-sunken p-4 text-[15px] text-cs-muted">No hay inventario disponible del cual descontar.</p>
            ) : (
              <div className="space-y-3">
                <Field label="¿De dónde sale?">
                  <select value={inventoryId} onChange={(event) => { setInventoryId(event.target.value); setError('') }} className="auth-input">
                    {availableInventory.map((inventory) => <option key={inventory.id} value={inventory.id}>{inventory.productVariantId ? [inventory.productName, inventory.variantValue1, inventory.variantValue2].filter(Boolean).join(' · ') : inventory.categoryName} · {inventory.baleCode} · {inventory.availablePieces} disp.</option>)}
                  </select>
                </Field>
                <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
                  <QuantityStepper id="damage-quantity" label="Cantidad" value={quantity} onChange={(value) => { setQuantity(value); setError('') }} />
                  <Field label="Motivo"><input value={reason} maxLength="200" onChange={(event) => { setReason(event.target.value); setError('') }} placeholder="Ej. Manchas o roturas" className="auth-input" /></Field>
                </div>
                {error && <p role="alert" className="rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger">{error}</p>}
                {saved && <p role="status" className="flex items-center gap-2 rounded-2xl bg-cs-success-soft p-3 text-sm font-semibold text-cs-success"><CircleCheck aria-hidden="true" size={18} />{saved}</p>}
                <button type="submit" disabled={saving} className="auth-primary inline-flex min-h-[3.25rem] w-full items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-60">
                  {saving && <LoaderCircle aria-hidden="true" className="animate-spin" size={18} />}{saving ? 'Guardando…' : 'Registrar daño'}
                </button>
              </div>
            )}
          </Card>
        </form>

        <section aria-labelledby="damaged-list-title" className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h2 id="damaged-list-title" className="text-[17px] font-bold">Registrados</h2>
            <p className="text-[13px] text-cs-muted"><b className="text-[15px] tabular-nums text-cs-ink">{damagedTotal}</b> {inventoryQuantityLabel(damagedTotal, terms)}</p>
          </div>
          <Segmented label="Qué daños ver" options={[{ id: 'current', label: `${terms.purchasePlural} vigentes` }, { id: 'archived', label: 'En archivo' }]} value={view} onChange={setView} />
          {(list.isLoading || list.error) && <div className="mt-3"><LoadNotice error={list.error} onRetry={list.refetch} /></div>}
          {list.isLoading ? null : damagedProducts.length === 0 ? (
            <p className="mt-3 rounded-2xl bg-cs-sunken p-4 text-[15px] text-cs-muted">{view === 'archived' ? 'No hay daños en compras archivadas.' : 'No hay daños registrados.'}</p>
          ) : (
            <ul className="mt-3 divide-y divide-cs-line">
              {damagedProducts.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                  <span className="min-w-0">
                    <b className="block truncate text-[15px]">{item.category}</b>
                    <span className="block truncate text-[13px] text-cs-muted">{item.baleCode} · {item.reason || 'Sin motivo'}</span>
                  </span>
                  <span className="shrink-0 rounded-full bg-amber-50 px-3 py-1 text-sm font-extrabold tabular-nums text-amber-800">{item.quantity}</span>
                </li>
              ))}
            </ul>
          )}
          <LoadMore list={list} label="Cargar más daños" />
        </section>
      </div>
    </div>
  )
}

export default DamagedProductsPage
