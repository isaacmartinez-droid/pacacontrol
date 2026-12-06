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
