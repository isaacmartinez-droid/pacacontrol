import { useParams } from 'react-router-dom'
import LoadMore from '../components/common/LoadMore'
import LoadNotice from '../components/common/LoadNotice'
import PageHeader from '../components/common/PageHeader'
import PrintSheet, { SheetHeader, SheetItems, SheetTotals, issuedToday, useItemLabel } from '../components/print/PrintSheet'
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
        : sales.length === 0
        ? <p className="py-4 text-[14px] text-[#4b5563]">Todavía no tiene pedidos.</p>
        : (
          <ol className="divide-y divide-[#d1d5db]">
            {sales.map((sale) => (
              <li key={sale.id} className="break-inside-avoid py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <h3 className="text-[15px] font-bold">{sale.dateLabel}</h3>
                  <p className="text-[13px] font-semibold">{sale.balance > 0 ? `Debe ${formatCurrency(sale.balance)}` : 'Pagado'}</p>
                </div>
                {(sale.items?.length ?? 0) > 0 && <SheetItems items={sale.items} itemLabel={itemLabel} />}
                <p className="mt-1 flex flex-wrap justify-end gap-x-4 text-[13px] tabular-nums">
                  <span>Total <b>{formatCurrency(sale.total)}</b></span>
                  <span>Abonado <b>{formatCurrency(sale.paidAmount)}</b></span>
                  <span>Saldo <b>{formatCurrency(sale.balance)}</b></span>
                </p>
              </li>
            ))}
          </ol>
        )}
      <div className="print-hide"><LoadMore list={history} label="Cargar más pedidos" /></div>
      <SheetTotals rows={[
        ['Comprado', formatCurrency(summary.purchased)],
        ['Pagado', formatCurrency(summary.paid)],
        ['Debe hoy', formatCurrency(summary.balance), true],
      ]} />
    </PrintSheet>
  )
}
