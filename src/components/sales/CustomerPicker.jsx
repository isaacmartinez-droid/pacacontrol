import { useState } from 'react'
import { Search, UserPlus, X } from 'lucide-react'
import { useCustomerSearch } from '../../hooks/useCustomers'

// Busca clientes en el servidor en lugar de descargarlos todos. Sin cliente, es
// una venta de mostrador.
export default function CustomerPicker({ customerId, customerName, onSelect, fieldProps }) {
  const [text, setText] = useState('')
  const { customers, isSearching, error } = useCustomerSearch(text)

  if (customerId !== 'walk-in') {
    return (
      <div className="flex min-h-12 items-center justify-between gap-3 rounded-xl bg-brand-50 pl-4 text-sm font-bold text-brand-900">
        <span className="min-w-0 truncate">{customerId === 'new' ? 'Cliente nuevo' : customerName}</span>
        <button type="button" onClick={() => onSelect({ customerId: 'walk-in', customerName: '' })} aria-label="Quitar cliente" className="grid size-12 shrink-0 place-items-center"><X aria-hidden="true" size={18} /></button>
      </div>
    )
  }

  const choose = (selection) => {
    setText('')
    onSelect(selection)
  }
  return (
    <div>
      <label className="relative block">
        <span className="sr-only">Buscar cliente</span>
        <Search aria-hidden="true" size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
        <input type="search" enterKeyHint="search" autoComplete="off" {...fieldProps} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} placeholder="Buscar por nombre o teléfono" className="sale-input sale-input--icon" />
      </label>
      {text.trim() && (
        <ul aria-label="Clientes encontrados" className="mt-2 divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
          {customers.map((customer) => (
            <li key={customer.id}>
              <button type="button" onClick={() => choose({ customerId: customer.id, customerName: customer.name })} className="flex min-h-12 w-full items-center justify-between gap-3 px-4 text-left text-sm font-bold text-slate-800">
                <span className="min-w-0 truncate">{customer.name}</span>
                <span className="shrink-0 text-xs font-medium text-slate-500">{customer.phone}</span>
              </button>
            </li>
          ))}
          {!customers.length && <li role="status" className="px-4 py-3 text-sm text-slate-600">{error ? error.message : isSearching ? 'Buscando…' : 'No encontramos ese cliente.'}</li>}
        </ul>
      )}
      <button type="button" onClick={() => choose({ customerId: 'new', customerName: '', newCustomerName: text.trim() })} className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm font-bold text-brand-800"><UserPlus aria-hidden="true" size={17} />Crear cliente nuevo</button>
      {!text.trim() && <p className="text-xs text-slate-500">Si no eliges a nadie, se registra como venta de mostrador.</p>}
    </div>
  )
}
