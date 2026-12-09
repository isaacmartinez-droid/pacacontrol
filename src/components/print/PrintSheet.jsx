import { useEffect } from 'react'
import { MessageCircle, Printer, X } from 'lucide-react'
import PageHeader from '../common/PageHeader'
import { formatCurrency } from '../../utils/currency'

// Hoja limpia para imprimir o guardar como PDF (estado de cuenta y recibo).
// En impresión solo queda .print-sheet; el resto de la app se oculta en index.css.
// Con onClose se abre encima de una lista (descargas) y cierra en vez de regresar.
export default function PrintSheet({ title, backTo, whatsappHref, onClose, children }) {
  useEffect(() => {
    document.body.classList.add('has-print-sheet')
    return () => document.body.classList.remove('has-print-sheet')
  }, [])

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <div className="print-hide">
        {onClose ? (
          <header className="page-frame flex items-center gap-3 px-4 pb-2 pt-[max(1rem,env(safe-area-inset-top))] sm:px-5 md:px-8 md:pt-6 xl:px-10">
            <button type="button" onClick={onClose} aria-label="Cerrar" title="Cerrar" className="topbar-button grid size-12 shrink-0 place-items-center rounded-full bg-cs-surface text-cs-ink shadow-cs-card hover:bg-cs-sunken"><X aria-hidden="true" size={20} /></button>
            <h1 className="min-w-0 truncate text-[1.375rem] font-extrabold leading-7 tracking-tight md:text-2xl">{title}</h1>
          </header>
        ) : <PageHeader title={title} backTo={backTo} />}
      </div>
      <div className="page-content pb-8 pt-3">
        <div className={`print-hide mx-auto mb-4 grid max-w-2xl gap-2 ${whatsappHref ? 'sm:grid-cols-2' : ''}`}>
          <button type="button" onClick={() => window.print()} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-cs-accent px-4 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover">
            <Printer aria-hidden="true" size={18} />Guardar PDF / Imprimir
          </button>
          {whatsappHref && <a href={whatsappHref} target="_blank" rel="noreferrer" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-cs-surface px-4 text-[15px] font-bold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft">
            <MessageCircle aria-hidden="true" size={18} />Mandar por WhatsApp
          </a>}
        </div>
        <article className="print-sheet mx-auto max-w-2xl rounded-3xl bg-white p-5 text-[#111827] shadow-cs-card sm:p-8">
          {children}
        </article>
      </div>
    </div>
  )
}

export function SheetHeader({ businessName, documentTitle, issuedLabel, lines = [] }) {
  return (
    <header className="border-b border-[#d1d5db] pb-4">
      <p className="text-[13px] font-semibold uppercase tracking-wide text-[#4b5563]">{documentTitle}</p>
      <h2 className="mt-1 text-[22px] font-extrabold leading-7">{businessName}</h2>
      <dl className="mt-3 grid gap-1 text-[14px] sm:grid-cols-2">
        {lines.filter(([, value]) => value).map(([label, value]) => (
          <div key={label} className="flex gap-1"><dt className="text-[#4b5563]">{label}:</dt><dd className="font-semibold">{value}</dd></div>
        ))}
        <div className="flex gap-1"><dt className="text-[#4b5563]">Emitido:</dt><dd className="font-semibold">{issuedLabel}</dd></div>
      </dl>
    </header>
  )
}

export function SheetItems({ items, itemLabel }) {
  return (
    <ul className="divide-y divide-[#e5e7eb]">
      {items.map((item) => (
        <li key={item.id} className="flex justify-between gap-3 py-1.5 text-[13px]">
          <span className="min-w-0">{itemLabel(item)} <span className="text-[#4b5563]">· {item.quantity} × {formatCurrency(item.unitPrice)}</span></span>
          <span className="shrink-0 tabular-nums">{formatCurrency(item.quantity * item.unitPrice)}</span>
        </li>
      ))}
    </ul>
  )
}

export function SheetTotals({ rows }) {
  return (
    <dl className="mt-4 space-y-1 border-t-2 border-[#111827] pt-3">
      {rows.map(([label, value, strong]) => (
        <div key={label} className={`flex justify-between gap-3 ${strong ? 'text-[17px] font-extrabold' : 'text-[14px]'}`}>
          <dt>{label}</dt><dd className="tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

export function useItemLabel(baleInventory = []) {
  const byId = new Map(baleInventory.map((row) => [row.id, row]))
  return (item) => {
    const row = byId.get(item.baleInventoryId)
    if (row?.productName) return [row.productName, row.variantValue1, row.variantValue2].filter(Boolean).join(' · ')
    return item.categoryName
  }
}

export const issuedToday = () => new Date().toLocaleDateString('es-NI', { dateStyle: 'long', timeZone: 'America/Managua' })
