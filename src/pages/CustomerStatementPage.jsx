import { useParams } from 'react-router-dom'
import LoadMore from '../components/common/LoadMore'
import LoadNotice from '../components/common/LoadNotice'
import PageHeader from '../components/common/PageHeader'
import PrintSheet, { SheetHeader, SheetTotals, issuedToday, useItemLabel } from '../components/print/PrintSheet'
import StatementSales from '../components/print/StatementSales'
import { usePacaData } from '../context/PacaDataContext'
import { useCustomer, useCustomerSales } from '../hooks/useCustomers'
import { useInventoryData } from '../hooks/useInventoryData'
import { statementWhatsappText, summarizeStatement, whatsappUrl } from '../utils/accountStatement'
import { formatCurrency } from '../utils/currency'

export default function CustomerStatementPage() {
  const { customerId } = useParams()
  const { data } = usePacaData()
  const { customer, error, refetch } = useCustomer(customerId)
  const history = useCustomerSales(customerId)
  const itemLabel = useItemLabel(useInventoryData().baleInventory)
  const backTo = `/clientes/${customerId}`

  if (error || !customer) return <div className="min-h-full bg-cs-canvas"><PageHeader title="Estado de cuenta" backTo={backTo} /><div className="page-content py-4"><LoadNotice error={error} onRetry={refetch} label="Cargando cliente…" /></div></div>

  const businessName = data.businessProfile?.businessName || 'Mi negocio'
  const sales = history.sales
  // Los totales del cliente vienen completos aunque la lista esté paginada.
  const summary = { ...summarizeStatement(sales), ...history.totals }
  const text = statementWhatsappText({ customerName: customer.name, businessName, summary })

  return (
    <PrintSheet title="Estado de cuenta" backTo={backTo} whatsappHref={whatsappUrl(customer.phone, text)}>
      <SheetHeader businessName={businessName} documentTitle="Estado de cuenta" issuedLabel={issuedToday()} lines={[['Cliente', customer.name], ['Teléfono', customer.phone]]} />
      {history.isLoading || history.error
        ? <div className="print-hide py-4"><LoadNotice error={history.error} onRetry={history.refetch} label="Cargando pedidos…" /></div>
        : <StatementSales sales={sales} itemLabel={itemLabel} />}
      <div className="print-hide"><LoadMore list={history} label="Cargar más pedidos" /></div>
      <SheetTotals rows={[
        ['Comprado', formatCurrency(summary.purchased)],
        ['Pagado', formatCurrency(summary.paid)],
        ['Debe hoy', formatCurrency(summary.balance), true],
      ]} />
    </PrintSheet>
  )
}
