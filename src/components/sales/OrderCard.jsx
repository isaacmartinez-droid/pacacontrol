import { useState } from 'react'
import { ChevronDown, LoaderCircle, Pencil, ReceiptText, Store, Truck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { formatCurrency } from '../../utils/currency'
import { usePacaData } from '../../context/PacaDataContext'
import { getBusinessTerms, inventoryQuantityLabel } from '../../utils/businessProfile'

const deliverySteps = [
  { id: 'to_prepare', label: 'Preparar', status: 'Por preparar' },
  { id: 'ready', label: 'Listo', status: 'Listo' },
  { id: 'on_the_way', label: 'En camino', status: 'En camino' },
  { id: 'delivered', label: 'Entregado', status: 'Entregado' },
]
const pickupSteps = [
  { id: 'to_prepare', label: 'Preparar', status: 'Por preparar' },
  { id: 'ready', label: 'Listo', status: 'Listo para retirar' },
  { id: 'delivered', label: 'Retirado', status: 'Retirado' },
]

export function getOrderSteps(sale) {
  return sale.fulfillmentMethod === 'delivery' ? deliverySteps : pickupSteps
}

const methodLabels = { cash: 'Efectivo', transfer: 'Transferencia', card: 'Tarjeta', other: 'Otro' }
const paidAtLabel = (value) => value ? new Date(value).toLocaleString('es-NI', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Managua' }) : ''

// Pagos registrados de un pedido, en orden: primero, segundo y adicionales.
export function getOrderPayments(sale) {
  return [
    { id: 'first', amount: sale.firstPaymentAmount, method: sale.firstPaymentMethod, at: sale.firstPaymentAt },
    { id: 'second', amount: sale.secondPaymentAmount, method: sale.secondPaymentMethod, at: sale.secondPaymentAt },
    ...(sale.additionalPayments ?? []).map((payment) => ({ id: payment.id, amount: payment.amount, method: payment.method, at: payment.paidAt })),
  ].filter((payment) => Number(payment.amount) > 0)
}

function initials(name = '') {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '·'
}

// Tarjeta de pedido: estado de pago y de entrega a la vista y una sola acción
// principal según lo que falta (cobrar el saldo o avanzar la entrega).
// hideCustomer: dentro del detalle de un cliente el nombre sobra; se titula con la fecha.
function OrderCard({ sale, onAdvanceStatus, onConfirmPayment, isUpdating = false, highlighted = false, hideCustomer = false }) {
  const { data } = usePacaData()
  const terms = getBusinessTerms(data.businessProfile)
  const [finalPaymentMethod, setFinalPaymentMethod] = useState('cash')
  const steps = getOrderSteps(sale)
  const currentIndex = Math.max(0, steps.findIndex((step) => step.id === sale.deliveryStatus))
  const current = steps[currentIndex]
  const nextStep = steps[currentIndex + 1]
  const isPaid = sale.paymentStatus === 'paid'
  const isDelivered = currentIndex === steps.length - 1
  const canEdit = !sale.hasArchivedInventory
  const DeliveryIcon = sale.fulfillmentMethod === 'delivery' ? Truck : Store
  const payments = getOrderPayments(sale)

  return (
    <article className={`flex flex-col rounded-3xl bg-cs-surface p-4 text-cs-ink shadow-cs-card sm:p-5 ${highlighted ? 'ring-2 ring-cs-accent' : ''}`}>
      <div className={`grid items-start gap-3 ${hideCustomer ? 'grid-cols-[minmax(0,1fr)_auto]' : 'grid-cols-[2.75rem_minmax(0,1fr)_auto]'}`}>
        {!hideCustomer && <span aria-hidden="true" className="grid size-11 place-items-center rounded-full bg-cs-accent-soft text-[15px] font-extrabold text-cs-on-accent-soft">{initials(sale.customerName)}</span>}
        <div className="min-w-0">
          <h3 className="truncate text-[15px] font-bold leading-6">{hideCustomer ? sale.dateLabel : sale.customerName}</h3>
          <p className="truncate text-[13px] text-cs-muted">{sale.pieces} {inventoryQuantityLabel(sale.pieces, terms)}{hideCustomer ? '' : ` · ${sale.dateLabel}`}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1 text-[13px] text-cs-muted"><span className="inline-flex items-center gap-1 whitespace-nowrap"><DeliveryIcon aria-hidden="true" size={14} />{sale.fulfillmentMethod === 'delivery' ? 'Envío al cliente' : 'Retiro en tienda'}</span>{sale.baleCodes?.length > 0 && <span className="break-all">· {sale.baleCodes.join(', ')}</span>}</p>
        </div>
        <p className="text-[17px] font-extrabold tabular-nums">{formatCurrency(sale.total)}</p>
      </div>

      <div className="mt-3 flex flex-wrap gap-2" aria-label="Estado del pedido">
        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${isPaid ? 'bg-cs-success-soft text-cs-success' : 'bg-amber-50 text-amber-800'}`}>
          <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />{isPaid ? 'Pagado' : `Debe ${formatCurrency(sale.balance)}`}
        </span>
        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${isDelivered ? 'bg-cs-success-soft text-cs-success' : 'bg-cs-sunken text-cs-ink'}`}>
          <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />{current.status}
        </span>
      </div>

      <ol className="mt-3 flex items-center gap-1.5" aria-label={`Entrega: paso ${currentIndex + 1} de ${steps.length}`}>
        {steps.map((step, index) => <li key={step.id} className={`h-1.5 flex-1 rounded-full ${index <= currentIndex ? 'bg-cs-accent' : 'bg-cs-sunken'}`}><span className="sr-only">{step.label}{index <= currentIndex ? ' (hecho)' : ''}</span></li>)}
      </ol>

      {sale.hasArchivedInventory && <p className="mt-3 rounded-2xl bg-cs-sunken p-3 text-[13px] font-semibold text-cs-muted">Contiene {terms.purchaseSingularLower} en archivo. Reactívala para corregir sus artículos. Las deudas y pagos se conservan.</p>}

      {!sale.isArchived && onConfirmPayment && !isPaid && (
        <div className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] gap-2">
          <label className="sr-only" htmlFor={`payment-${sale.id}`}>Método del pago final</label>
          <select id={`payment-${sale.id}`} value={finalPaymentMethod} onChange={(event) => setFinalPaymentMethod(event.target.value)} className="auth-input min-h-12 py-2 text-[15px]">
            <option value="cash">Efectivo</option><option value="transfer">Transferencia</option><option value="card">Tarjeta</option><option value="other">Otro</option>
          </select>
          <button type="button" disabled={isUpdating} onClick={() => onConfirmPayment(sale.id, finalPaymentMethod)} className="auth-primary inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-cs-accent px-4 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-60">
            {isUpdating && <LoaderCircle aria-hidden="true" className="animate-spin" size={17} />}{isUpdating ? 'Actualizando…' : 'Cobrar saldo'}
          </button>
        </div>
      )}

      {!sale.isArchived && onAdvanceStatus && nextStep && isPaid && (
        <button type="button" disabled={isUpdating} onClick={() => onAdvanceStatus(sale.id, nextStep.id)} className="auth-primary mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-cs-accent px-4 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:cursor-wait disabled:opacity-60">
          {isUpdating && <LoaderCircle aria-hidden="true" className="animate-spin" size={17} />}{isUpdating ? 'Actualizando…' : `Marcar como ${nextStep.label.toLowerCase()}`}
        </button>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {canEdit && <Link to={`/ventas/${sale.id}/editar`} className="summary-card inline-flex min-h-11 items-center gap-1.5 rounded-2xl px-3 text-sm font-bold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft"><Pencil aria-hidden="true" size={15} />Editar artículos, cliente o entrega</Link>}
        <Link to={`/ventas/${sale.id}/recibo`} className="summary-card inline-flex min-h-11 items-center gap-1.5 rounded-2xl px-3 text-sm font-bold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft"><ReceiptText aria-hidden="true" size={15} />Recibo</Link>
        {(sale.items?.length ?? 0) > 0 && (
          <details className="group w-full">
            <summary className="summary-card inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-2xl px-3 text-sm font-bold text-cs-muted hover:text-cs-ink">
              <ChevronDown aria-hidden="true" className="transition group-open:rotate-180" size={16} />Ver artículos individuales ({sale.items.length})
            </summary>
            <ul className="mt-1 divide-y divide-cs-line rounded-2xl bg-cs-sunken px-3">
              {sale.items.map((item) => (
                <li key={item.id} className="flex justify-between gap-3 py-2.5 text-[13px]">
                  <span className="min-w-0"><b className="block truncate text-cs-ink">{item.categoryName}</b><span className="text-cs-muted">{item.baleCode} · {item.quantity} × {formatCurrency(item.unitPrice)}</span></span>
                  <b className="shrink-0 tabular-nums">{formatCurrency(item.quantity * item.unitPrice)}</b>
                </li>
              ))}
            </ul>
          </details>
        )}
        {payments.length > 0 && (
          <details className="group w-full">
            <summary className="summary-card inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-2xl px-3 text-sm font-bold text-cs-muted hover:text-cs-ink">
              <ChevronDown aria-hidden="true" className="transition group-open:rotate-180" size={16} />Ver pagos ({payments.length})
            </summary>
            <ul className="mt-1 divide-y divide-cs-line rounded-2xl bg-cs-sunken px-3">
              {payments.map((payment, index) => (
                <li key={payment.id} className="flex justify-between gap-3 py-2.5 text-[13px]">
                  <span className="min-w-0"><b className="block text-cs-ink">Pago {index + 1} · {methodLabels[payment.method] ?? 'Sin registrar'}</b><span className="text-cs-muted">{paidAtLabel(payment.at)}</span></span>
                  <b className="shrink-0 tabular-nums">{formatCurrency(payment.amount)}</b>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </article>
  )
}

export default OrderCard
