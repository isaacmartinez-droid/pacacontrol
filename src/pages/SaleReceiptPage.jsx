import { useParams } from 'react-router-dom'
import LoadNotice from '../components/common/LoadNotice'
import PageHeader from '../components/common/PageHeader'
import PrintSheet, { SheetHeader, SheetItems, SheetTotals, issuedToday, useItemLabel } from '../components/print/PrintSheet'
import { getOrderPayments, getOrderSteps } from '../components/sales/OrderCard'
import { usePacaData } from '../context/PacaDataContext'
import { useCustomer } from '../hooks/useCustomers'
import { useSaleEditor } from '../hooks/useSaleActions'
import { receiptWhatsappText, whatsappUrl } from '../utils/accountStatement'
import { formatCurrency } from '../utils/currency'

const methodLabels = { cash: 'Efectivo', transfer: 'Transferencia', card: 'Tarjeta', other: 'Otro' }

export default function SaleReceiptPage() {
  const { saleId } = useParams()
  const { sale, baleInventory, isLoading, error, refetch } = useSaleEditor(saleId)
  if (!sale) return <div className="min-h-full bg-cs-canvas"><PageHeader title="Recibo" backTo="/ventas" /><div className="page-content py-4"><LoadNotice error={error ?? (isLoading ? null : 'No encontramos este pedido.')} onRetry={refetch} label="Cargando pedido…" /></div></div>
  return sale.customerId ? <ReceiptWithCustomer sale={sale} baleInventory={baleInventory} /> : <Receipt sale={sale} baleInventory={baleInventory} />
}

function ReceiptWithCustomer({ sale, baleInventory }) {
  const { customer } = useCustomer(sale.customerId)
  return <Receipt sale={sale} baleInventory={baleInventory} phone={customer?.phone ?? ''} />
}

function Receipt({ sale, baleInventory, phone = '' }) {
  const { data } = usePacaData()
  const itemLabel = useItemLabel(baleInventory)
  const businessName = data.businessProfile?.businessName || 'Mi negocio'
  const customerName = sale.customerId ? sale.customerName : ''
  const methods = [...new Set(getOrderPayments(sale).map((payment) => methodLabels[payment.method]).filter(Boolean))]
  const step = getOrderSteps(sale).find((item) => item.id === sale.deliveryStatus)
  const delivery = `${sale.fulfillmentMethod === 'delivery' ? 'Envío al cliente' : 'Retiro en tienda'}${step ? ` · ${step.status}` : ''}`
  const text = receiptWhatsappText({ customerName, businessName, sale })

  return (
    <PrintSheet title="Recibo" backTo="/ventas" whatsappHref={whatsappUrl(phone, text)}>
      <SheetHeader businessName={businessName} documentTitle="Recibo" issuedLabel={issuedToday()} lines={[
        ['Pedido', `${sale.dateLabel} · N.º ${String(sale.id).slice(0, 8).toUpperCase()}`],
        ['Cliente', sale.customerName],
        ['Teléfono', phone],
        ['Pago', methods.join(', ') || 'Sin pago registrado'],
        ['Entrega', delivery],
      ]} />
      <div className="py-3">{(sale.items?.length ?? 0) > 0 ? <SheetItems items={sale.items} itemLabel={itemLabel} /> : <p className="text-[14px] text-[#4b5563]">Sin artículos registrados.</p>}</div>
      <SheetTotals rows={[
        ...(sale.deliveryCharge > 0 ? [['Envío', formatCurrency(sale.deliveryCharge)]] : []),
        ['Total', formatCurrency(sale.total)],
        ['Pagado', formatCurrency(sale.paidAmount)],
        ['Saldo', formatCurrency(sale.balance), true],
      ]} />
    </PrintSheet>
  )
}
