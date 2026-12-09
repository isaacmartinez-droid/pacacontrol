import { SheetItems } from './PrintSheet'
import { formatCurrency } from '../../utils/currency'

// Pedidos del estado de cuenta: uno por cliente o todos juntos en una hoja.
export default function StatementSales({ sales, itemLabel }) {
  if (sales.length === 0) return <p className="py-4 text-[14px] text-[#4b5563]">Todavía no tiene pedidos.</p>
  return (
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
  )
}
