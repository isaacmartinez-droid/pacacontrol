// Variantes de producto y reparto de gastos de compra por producto.
export const MAX_PRODUCT_VARIANTS = 50

export const productAttributeOptions = [
  { key: 'size', label: 'Talla' },
  { key: 'color', label: 'Color' },
  { key: 'presentation', label: 'Presentación' },
  { key: 'material', label: 'Material' },
  { key: 'custom', label: 'Otra' },
]

export function productAttributeLabel(attribute) {
  if (attribute?.key === 'custom') return attribute.label || 'Otra'
  return productAttributeOptions.find((option) => option.key === attribute?.key)?.label ?? 'Característica'
}

export function variantLabel(variant) {
  return [variant?.value1, variant?.value2].filter(Boolean).join(' · ') || 'Única'
}

const clean = (value) => String(value ?? '').trim().replace(/\s+/g, ' ')

// "38, 39 ,40" -> ['38', '39', '40'] sin vacíos ni repetidos (sin importar mayúsculas).
export function parseVariantValues(text) {
  const seen = new Set()
  const values = []
  for (const part of String(text ?? '').split(',')) {
    const value = clean(part).slice(0, 40)
    const key = value.toLocaleLowerCase('es')
    if (!value || seen.has(key)) continue
    seen.add(key)
    values.push(value)
  }
  return values
}

// Combina los valores de 0, 1 o 2 características.
export function buildVariantCombinations(valueLists = []) {
  if (valueLists.length === 0) return [{ value1: '', value2: '' }]
  const [first = [], second] = valueLists
  if (valueLists.length === 1) return first.map((value1) => ({ value1, value2: '' }))
  return first.flatMap((value1) => (second ?? []).map((value2) => ({ value1, value2 })))
}

export const variantKey = (variant) => `${clean(variant.value1).toLocaleLowerCase('es')}\u001f${clean(variant.value2).toLocaleLowerCase('es')}`

// Igual que register_product_purchase: transporte y otros gastos se reparten
// según cantidad × costo; el último renglón absorbe el residuo del redondeo.
export function calculateLandedCosts(lines, extraCosts = 0) {
  const valid = lines.map((line) => ({ quantity: Number(line.quantity) || 0, unitCost: Math.round((Number(line.unitCost) || 0) * 100) / 100 }))
  const purchase = valid.reduce((sum, line) => sum + line.quantity * line.unitCost, 0)
  const extra = Number(extraCosts) || 0
  if (purchase <= 0) return valid.map((line) => line.unitCost)
  let assigned = 0
  const lastIndex = valid.reduce((last, line, index) => line.quantity > 0 ? index : last, -1)
  return valid.map((line, index) => {
    if (line.quantity <= 0) return line.unitCost
    if (index < lastIndex) {
      const landed = Math.round((line.unitCost + (extra * (line.quantity * line.unitCost) / purchase) / line.quantity) * 10000) / 10000
      assigned += landed * line.quantity
      return landed
    }
    return Math.max(0, Math.round(((purchase + extra - assigned) / line.quantity) * 10000) / 10000)
  })
}

// Existencias para vender por producto, igual que la base: compras activas por
// producto, primero lo que vence antes y luego de la más antigua a la más nueva. `extraByInventory` suma lo que un
// pedido en corrección ya tenía apartado en cada renglón.
export function productSaleStock(baleInventory = [], bales = [], extraByInventory = new Map()) {
  const baleById = new Map(bales.map((bale) => [bale.id, bale]))
  const rows = baleInventory
    .filter((row) => row.productVariantId && row.isActive !== false)
    .map((row) => ({ ...row, sellable: (Number(row.availablePieces) || 0) + (extraByInventory.get(row.id) ?? 0) }))
    .sort((a, b) => {
      const left = baleById.get(a.baleId)
      const right = baleById.get(b.baleId)
      // Primero lo que vence antes (sin fecha al final), luego la compra más antigua.
      return String(a.expiresOn || '9999-12-31').localeCompare(String(b.expiresOn || '9999-12-31'))
        || String(left?.purchaseDate ?? '9999-12-31').localeCompare(String(right?.purchaseDate ?? '9999-12-31'))
        || String(left?.code ?? a.baleCode).localeCompare(String(right?.code ?? b.baleCode), 'es', { numeric: true })
        || String(a.id).localeCompare(String(b.id))
    })
  const stock = new Map()
  for (const row of rows) {
    const entry = stock.get(row.productVariantId) ?? {
      variantId: row.productVariantId,
      productId: row.productId,
      label: [row.productName, row.variantValue1, row.variantValue2].filter(Boolean).join(' · '),
      recommendedUnitPrice: Number(row.recommendedUnitPrice) || 0,
      available: 0,
      rows: [],
    }
    if (row.sellable > 0) {
      entry.available += row.sellable
      entry.rows.push({ id: row.id, available: row.sellable, unitCost: Number(row.estimatedUnitCost) || 0 })
    }
    stock.set(row.productVariantId, entry)
  }
  return stock
}

// Costo de vender `quantity` unidades en el mismo orden que productSaleStock.
export function fifoCost(entry, quantity) {
  let left = Math.max(0, Number(quantity) || 0)
  let cost = 0
  for (const row of entry?.rows ?? []) {
    if (left <= 0) break
    const take = Math.min(left, row.available)
    cost += take * row.unitCost
    left -= take
  }
  return cost
}

// Productos con existencias para vender: cada variante trae su `stock`
// (ver productSaleStock). Un producto sin características no pide variante.
export function sellableProducts(products = [], stock = new Map()) {
  return products
    .map((product) => ({
      ...product,
      variants: product.variants
        .map((variant) => ({ ...variant, stock: stock.get(variant.id) }))
        .filter((variant) => variant.stock?.available > 0),
    }))
    .filter((product) => product.variants.length > 0)
    .map((product) => ({ ...product, available: product.variants.reduce((sum, variant) => sum + variant.stock.available, 0) }))
}

export const needsVariantChoice = (product) => Boolean(product) && (product.variants.length > 1 || Boolean(product.variants[0]?.value1 || product.variants[0]?.value2))
