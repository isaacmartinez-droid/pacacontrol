import { useState } from 'react'
import { Search } from 'lucide-react'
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
      || option.variants.some((variant) => normalize(variant.sku).includes(needle)))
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
            {matches.map((option) => <option key={option.id} value={option.id}>{option.name} · {option.available} disponibles</option>)}
          </select>
        </Field>
        {needsVariantChoice(product) && (
          <Field label="Variante" error={textFor(variantField)}>
            <select {...fieldProps(variantField)} required value={item.variantId} onChange={(event) => onChange('variantId', event.target.value)} className="auth-input">
              <option value="">Elige la variante</option>
              {product.variants.map((variant) => <option key={variant.id} value={variant.id}>{variantLabel(variant)} · {variant.stock.available} disponibles</option>)}
            </select>
          </Field>
        )}
      </div>
    </div>
  )
}
