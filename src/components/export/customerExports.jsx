import { SheetHeader, SheetTotals, issuedToday } from '../print/PrintSheet'
import StatementSales from '../print/StatementSales'
import { summarizeStatement } from '../../utils/accountStatement'
import { formatCurrency } from '../../utils/currency'
import { groupSalesByCustomer } from '../../utils/listExport'

export const customerColumns = [
  { key: 'name', label: 'Cliente' },
  { key: 'phone', label: 'Teléfono' },
  { key: 'priority', label: 'Prioritario', pdf: false, value: (row) => Boolean(row.priority) },
  { key: 'purchases', label: 'Compras', type: 'number' },
  { key: 'totalSpent', label: 'Comprado', type: 'money', total: true },
  { key: 'balance', label: 'Debe', type: 'money', total: true, value: (row) => row.balance ?? 0 },
]

// Un estado de cuenta por cliente, con salto de página entre ellos. Los pedidos
// llegan ya juntos (una sola consulta), no uno por cliente.
export function AllStatements({ customers, sales, businessName, itemLabel }) {
  const byCustomer = groupSalesByCustomer(sales)
  if (customers.length === 0) return <p className="py-4 text-[14px] text-[#4b5563]">No hay clientes con este filtro.</p>
  return customers.map((customer, index) => {
    const own = byCustomer.get(customer.id) ?? []
    const summary = summarizeStatement(own)
    return (
      <section key={customer.id} className={index < customers.length - 1 ? 'print-break mb-8 border-b-4 border-dashed border-[#d1d5db] pb-8 print:mb-0 print:border-0 print:pb-0' : ''}>
        <SheetHeader businessName={businessName} documentTitle="Estado de cuenta" issuedLabel={issuedToday()} lines={[['Cliente', customer.name], ['Teléfono', customer.phone]]} />
        <StatementSales sales={own} itemLabel={itemLabel} />
        <SheetTotals rows={[
          ['Comprado', formatCurrency(summary.purchased)],
          ['Pagado', formatCurrency(summary.paid)],
          ['Debe hoy', formatCurrency(summary.balance), true],
        ]} />
      </section>
    )
  })
}
