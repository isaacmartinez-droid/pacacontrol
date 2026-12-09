import { useState } from 'react'
import { CircleCheck, Crown, FileText, Pencil, Phone, ReceiptText } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import EmptyState from '../components/common/EmptyState'
import FitAmount from '../components/common/FitAmount'
import LoadMore from '../components/common/LoadMore'
import LoadNotice from '../components/common/LoadNotice'
import PageHeader from '../components/common/PageHeader'
import OrderCard from '../components/sales/OrderCard'
import { useCustomer, useCustomerSales } from '../hooks/useCustomers'
import { useSaleActions } from '../hooks/useSaleActions'
import { formatCurrency } from '../utils/currency'
import { customerInitials } from './CustomersPage'
import { friendlyErrorMessage } from '../utils/errorMessages'

export default function CustomerDetailPage() {
  const { customerId } = useParams()
  const { payBalance, setDeliveryStatus } = useSaleActions()
  const { customer, isLoading, error, refetch } = useCustomer(customerId)
  const history = useCustomerSales(customerId)
  const { sales, totals } = history
  const saleById = (saleId) => sales.find((sale) => sale.id === saleId)
  const [updatingId, setUpdatingId] = useState('')
  const [message, setMessage] = useState({ tone: '', text: '' })

  async function run(saleId, action, success) {
    setUpdatingId(saleId)
    setMessage({ tone: '', text: '' })
    try {
      await action()
      setMessage({ tone: 'ok', text: success })
    } catch (error) {
      setMessage({ tone: 'error', text: friendlyErrorMessage(error, 'No fue posible actualizar el pedido.') })
    } finally {
      setUpdatingId('')
    }
  }

  if (error) return <div className="min-h-full bg-cs-canvas"><PageHeader title="Cliente" backTo="/clientes" /><div className="page-content py-4"><LoadNotice error={error} onRetry={refetch} /></div></div>
  if (!customer && !isLoading) return <div className="min-h-full bg-cs-canvas"><PageHeader title="Cliente no encontrado" backTo="/clientes" /><div className="page-content py-4"><EmptyState icon={ReceiptText} title="Este cliente no está disponible" description="Puede haberse eliminado o no pertenecer a esta cuenta." /></div></div>
  if (!customer) return <div className="min-h-full bg-cs-canvas"><PageHeader title="Cargando cliente…" backTo="/clientes" /></div>

  const phoneHref = customer.phone ? `tel:${customer.phone.replace(/[^\d+]/g, '')}` : ''

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title={customer.name} backTo="/clientes" />
      <div className="page-content grid items-start gap-4 pb-5 pt-3 md:pb-8 lg:grid-cols-[minmax(19rem,22rem)_minmax(0,1fr)] lg:gap-6">
        <div className="space-y-4 lg:sticky lg:top-6">
          <section className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
            <div className="flex items-center gap-3">
              <span aria-hidden="true" className="grid size-14 shrink-0 place-items-center rounded-full bg-cs-accent-soft text-lg font-extrabold text-cs-on-accent-soft">{customerInitials(customer.name)}</span>
              <div className="min-w-0">
                <h2 className="sr-only">Datos de contacto</h2>
                <p className={customer.phone ? 'text-[17px] font-bold tabular-nums' : 'text-[15px] text-cs-muted'}>{customer.phone || 'Sin teléfono registrado'}</p>                {customer.priority && <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-800"><Crown aria-hidden="true" size={12} />Prioritario</span>}
              </div>
            </div>
            <div className={`mt-4 grid gap-2 ${phoneHref ? 'grid-cols-2' : 'grid-cols-1'}`}>
              {phoneHref && <a href={phoneHref} className="summary-card inline-flex min-h-11 items-center justify-center gap-1.5 rounded-2xl text-sm font-bold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft"><Phone aria-hidden="true" size={16} />Llamar</a>}
              <Link to={`/clientes/${customer.id}/editar`} className="summary-card inline-flex min-h-11 items-center justify-center gap-1.5 rounded-2xl text-sm font-bold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft"><Pencil aria-hidden="true" size={15} />Editar datos</Link>
              <Link to={`/clientes/${customer.id}/estado-de-cuenta`} className={`summary-card inline-flex min-h-11 items-center justify-center gap-1.5 rounded-2xl text-sm font-bold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft ${phoneHref ? 'col-span-2' : ''}`}><FileText aria-hidden="true" size={15} />Estado de cuenta</Link>
            </div>
          </section>

          <section aria-label="Resumen del cliente" className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
            {totals.balance > 0 ? (
              <div className="rounded-2xl bg-amber-50 p-4 text-amber-900">
                <p className="text-[13px] font-semibold">Te debe</p>
                <FitAmount as="p" minSize={18} className="text-[1.75rem] font-extrabold leading-9 tabular-nums">{formatCurrency(totals.balance)}</FitAmount>
                <p className="text-[13px]">En {totals.pendingOrders} {totals.pendingOrders === 1 ? 'pedido' : 'pedidos'}</p>
              </div>
            ) : (
              <p className="flex items-center gap-2 rounded-2xl bg-cs-success-soft p-4 text-[15px] font-bold text-cs-success"><CircleCheck aria-hidden="true" size={20} />Está al día{sales.length === 0 ? '' : ': no te debe nada'}</p>
            )}
            <dl className="mt-3 grid grid-cols-2 gap-2">
              <Metric label="Compró en total" value={formatCurrency(totals.purchased)} />
              <Metric label="Te ha pagado" value={formatCurrency(totals.paid)} />
              <Metric label="Pedidos" value={sales.length} />
              <Metric label="Ganancia estimada" value={`${totals.profit < 0 ? '−' : ''}${formatCurrency(Math.abs(totals.profit))}`} danger={totals.profit < 0} />
            </dl>
          </section>
        </div>

        <section aria-labelledby="customer-orders-title" className="min-w-0">
          <h2 id="customer-orders-title" className="mb-3 text-[17px] font-bold">Sus pedidos</h2>
          {message.text && <p role={message.tone === 'error' ? 'alert' : 'status'} className={`mb-3 rounded-2xl p-3 text-sm font-semibold ${message.tone === 'error' ? 'bg-cs-danger-soft text-cs-danger' : 'bg-cs-success-soft text-cs-success'}`}>{message.text}</p>}
          {history.isLoading || history.error
            ? <LoadNotice error={history.error} onRetry={history.refetch} label="Cargando pedidos…" />
            : sales.length === 0
            ? <EmptyState icon={ReceiptText} title="Todavía no tiene compras" description="Sus pedidos aparecerán aquí cuando registres una venta a su nombre." action={{ to: '/ventas/nueva', label: 'Registrar venta' }} />
            : <div className="grid gap-3 xl:grid-cols-2">{sales.map((sale) => (
              <OrderCard
                key={sale.id}
                sale={sale}
                hideCustomer
                isUpdating={updatingId === sale.id}
                onConfirmPayment={(saleId, method) => run(saleId, () => payBalance(saleById(saleId), method), 'Pago registrado. La deuda se actualizó.')}
                onAdvanceStatus={(saleId, status) => run(saleId, () => setDeliveryStatus(saleById(saleId), status), 'Estado de entrega actualizado.')}
              />
            ))}</div>}
          <LoadMore list={history} label="Cargar más pedidos" />
        </section>
      </div>
    </div>
  )
}

function Metric({ label, value, danger = false }) {
  return (
    <div className="min-w-0 rounded-2xl bg-cs-sunken p-3">
      <dt className="text-xs text-cs-muted">{label}</dt>
      <FitAmount as="dd" className={`mt-0.5 text-[15px] font-extrabold leading-6 tabular-nums ${danger ? 'text-cs-danger' : ''}`}>{value}</FitAmount>
    </div>
  )
}
