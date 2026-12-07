import { useState } from 'react'
import { Plus, Search, Zap } from 'lucide-react'
import BarcodeScanButton from '../common/BarcodeScanner'
import { Field } from './SaleFormParts'
import { needsVariantChoice, variantLabel } from '../../utils/productVariants'

const SEARCH_FROM = 7
const normalize = (value) => String(value ?? '').toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim()

export default function ProductSaleFields({ item, itemIndex, products, onChange, fieldProps, textFor }) {
  const [query, setQuery] = useState('')
  const product = products.find((option) => option.id === item.productId)
  const needle = normalize(query)
  const matches = needle
    ? products.filter((option) => option.id === item.productId || normalize(option.name).includes(needle)
      || normalize(option.brand).includes(needle)
      || option.variants.some((variant) => normalize(variant.sku).includes(needle) || variant.barcode === query.trim()))
    : products
  const productField = `items[${itemIndex}].productId`
  const variantField = `items[${itemIndex}].variantId`

  return (
    <div className="space-y-3">
      {products.length >= SEARCH_FROM && (
        <label className="flex min-h-12 items-center gap-2 rounded-2xl bg-cs-surface px-4 ring-1 ring-cs-line-strong focus-within:ring-2 focus-within:ring-cs-focus">
          <Search aria-hidden="true" className="shrink-0 text-cs-muted" size={18} />
          <span className="sr-only">Buscar producto</span>
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar por nombre o código" className="min-h-11 min-w-0 flex-1 self-stretch bg-transparent text-[15px] font-medium outline-none placeholder:text-cs-muted" />
        </label>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Producto" error={textFor(productField)}>
          <select {...fieldProps(productField)} required value={item.productId} onChange={(event) => onChange('productId', event.target.value)} className="auth-input">
            <option value="">{matches.length ? 'Elige un producto' : 'Ningún producto coincide'}</option>
            {matches.map((option) => <option key={option.id} value={option.id}>{option.name} · {option.available} {option.available === 1 ? 'disponible' : 'disponibles'}</option>)}
          </select>
        </Field>
        {needsVariantChoice(product) && (
          <Field label="Variante" error={textFor(variantField)}>
            <select {...fieldProps(variantField)} required value={item.variantId} onChange={(event) => onChange('variantId', event.target.value)} className="auth-input">
              <option value="">Elige la variante</option>
              {product.variants.map((variant) => <option key={variant.id} value={variant.id}>{variantLabel(variant)} · {variant.stock.available} {variant.stock.available === 1 ? 'disponible' : 'disponibles'}</option>)}
            </select>
          </Field>
        )}
      </div>
    </div>
  )
}

// Venta rápida: escanear o buscar y tocar suma una unidad de esa variante
// (si ya está en la venta, aumenta su cantidad).
export function QuickProductAdd({ products, onAdd }) {
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState('')
  const needle = normalize(query)
  // Cada palabra debe aparecer en el nombre, marca, variante o código ("tenis 39").
  const words = needle.split(/\s+/).filter(Boolean)
  const results = needle ? products.flatMap((product) => product.variants
    .filter((variant) => variant.barcode === query.trim() || words.every((word) =>
      normalize([product.name, product.brand, variantLabel(variant), variant.sku].join(' ')).includes(word)))
    .map((variant) => ({ product, variant }))).slice(0, 8) : []

  function add({ product, variant }) {
    onAdd(product.id, variant.id)
    setNotice(`+1 ${product.name}${needsVariantChoice(product) ? ' · ' + variantLabel(variant) : ''}`)
    setQuery('')
  }
  function scan(code) {
    for (const product of products) {
      const variant = product.variants.find((option) => option.barcode === code)
      if (variant) return add({ product, variant })
    }
    setNotice(`No hay existencias con el código ${code}.`)
  }

  return (
    <div className="rounded-2xl bg-cs-accent-soft/50 p-3">
      <p className="mb-2 flex items-center gap-1.5 text-[13px] font-bold text-cs-ink"><Zap aria-hidden="true" size={15} className="text-cs-accent" />Venta rápida</p>
      <div className="flex gap-2">
        <label className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-2xl bg-cs-surface px-4 ring-1 ring-cs-line-strong focus-within:ring-2 focus-within:ring-cs-focus">
          <Search aria-hidden="true" className="shrink-0 text-cs-muted" size={18} />
          <span className="sr-only">Agregar producto rápido</span>
          <input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setNotice('') }}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); if (results.length === 1) add(results[0]); else if (query.trim()) scan(query.trim()) } }}
            placeholder="Nombre, marca o código" className="min-h-11 min-w-0 flex-1 self-stretch bg-transparent text-[15px] font-medium outline-none placeholder:text-cs-muted" />
        </label>
        <BarcodeScanButton compact label="Escanear producto vendido" onCode={scan} />
      </div>
      {needle && (
        <ul className="mt-2 overflow-hidden rounded-2xl bg-cs-surface ring-1 ring-cs-line" aria-label="Agregar a la venta">
          {results.map(({ product, variant }) => (
            <li key={variant.id} className="border-b border-cs-line last:border-0">
              <button type="button" onClick={() => add({ product, variant })} className="summary-card flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-left hover:bg-cs-sunken">
                <span className="min-w-0"><b className="block truncate text-[15px]">{product.name}{needsVariantChoice(product) ? ` · ${variantLabel(variant)}` : ''}</b><span className="text-[13px] text-cs-muted">{variant.stock.available} {variant.stock.available === 1 ? 'disponible' : 'disponibles'}</span></span>
                <Plus aria-hidden="true" className="shrink-0 text-cs-accent" size={18} />
              </button>
            </li>
          ))}
          {results.length === 0 && <li className="px-4 py-3 text-sm text-cs-muted">Ningún producto con existencias coincide.</li>}
        </ul>
      )}
      {notice && <p role="status" className="mt-2 text-[13px] font-semibold text-cs-ink">{notice}</p>}
    </div>
  )
}
