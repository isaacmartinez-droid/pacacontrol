// Importar productos desde una hoja de cálculo guardada como CSV.
// Cada fila es una variante; las filas con el mismo nombre forman un producto.
import { MAX_PRODUCT_VARIANTS } from './productVariants.js'

export const IMPORT_COLUMNS = [
  ['name', 'Nombre'],
  ['brand', 'Marca'],
  ['category', 'Categoría'],
  ['price', 'Precio'],
  ['attribute1', 'Característica 1'],
  ['value1', 'Valor 1'],
  ['attribute2', 'Característica 2'],
  ['value2', 'Valor 2'],
  ['variantPrice', 'Precio de la variante'],
  ['barcode', 'Código de barras'],
  ['sku', 'Código'],
]

export const MAX_IMPORT_PRODUCTS = 500

const EXAMPLE_ROWS = [
  ['Base líquida', 'Marca ejemplo', 'Maquillaje', '450', 'Tono', 'Claro', '', '', '', '7501234567890', 'BASE-CL'],
  ['Base líquida', 'Marca ejemplo', 'Maquillaje', '450', 'Tono', 'Medio', '', '', '', '7501234567891', 'BASE-ME'],
  ['Perfume floral', '', 'Perfumes', '900', 'Presentación', '50 ml', '', '', '', '', ''],
  ['Perfume floral', '', 'Perfumes', '900', 'Presentación', '100 ml', '', '', '1500', '', ''],
  ['Esmalte', '', 'Uñas', '80', '', '', '', '', '', '', ''],
]

const csvCell = (value) => /[",\n\r;]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value

export function buildImportTemplate() {
  const lines = [IMPORT_COLUMNS.map(([, label]) => label), ...EXAMPLE_ROWS].map((row) => row.map(csvCell).join(','))
  return '﻿' + lines.join('\r\n') + '\r\n'
}

// CSV con comillas, separador coma o punto y coma (Excel en español usa ";").
export function parseCsv(text) {
  const source = String(text ?? '').replace(/^﻿/, '')
  const firstLine = source.split(/\r?\n/, 1)[0] ?? ''
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ','
  const rows = []
  let row = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') { cell += '"'; index += 1 }
      else if (char === '"') quoted = false
      else cell += char
    } else if (char === '"') quoted = true
    else if (char === delimiter) { row.push(cell); cell = '' }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += char
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows.filter((cells) => cells.some((value) => value.trim() !== ''))
}

const clean = (value) => String(value ?? '').trim().replace(/\s+/g, ' ')
const fold = (value) => clean(value).toLocaleLowerCase('es').normalize('NFD').replace(/[̀-ͯ]/g, '')

const HEADER_ALIASES = {
  name: ['nombre', 'producto', 'nombre del producto'],
  brand: ['marca'],
  category: ['categoria'],
  price: ['precio', 'precio de venta'],
  attribute1: ['caracteristica 1', 'caracteristica1'],
  value1: ['valor 1', 'valor1'],
  attribute2: ['caracteristica 2', 'caracteristica2'],
  value2: ['valor 2', 'valor2'],
  variantPrice: ['precio de la variante', 'precio variante'],
  barcode: ['codigo de barras', 'codigo barras', 'ean'],
  sku: ['codigo', 'sku', 'codigo interno'],
}

const ATTRIBUTE_KEYS = { talla: 'size', tallas: 'size', color: 'color', colores: 'color', presentacion: 'presentation', tamano: 'presentation', material: 'material' }

export function attributeFromName(name) {
  const value = clean(name)
  if (!value) return null
  const key = ATTRIBUTE_KEYS[fold(value)]
  return key ? { key } : { key: 'custom', label: value.slice(0, 30) }
}

// Acepta "1,500", "1.500,50", "C$ 450" o "450.5".
export function parseImportNumber(value) {
  let text = clean(value).replace(/c\$|\s/gi, '')
  if (!text) return null
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(text)) text = text.replaceAll('.', '').replace(',', '.')
  else if (/^\d+,\d{1,2}$/.test(text)) text = text.replace(',', '.')
  else text = text.replaceAll(',', '')
  const number = Number(text)
  return Number.isFinite(number) ? number : NaN
}

// Devuelve { products, errors, rowCount }. `existingNames` evita duplicar
// productos que ya están en el negocio.
export function rowsToProducts(rows, existingNames = []) {
  const errors = []
  if (rows.length < 2) return { products: [], errors: [{ row: 1, message: 'El archivo no trae productos. Usa la plantilla.' }], rowCount: 0 }
  const header = rows[0].map(fold)
  const columnIndex = {}
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const position = header.findIndex((label) => aliases.includes(label))
    if (position >= 0) columnIndex[field] = position
  }
  for (const required of ['name', 'category', 'price']) {
    if (columnIndex[required] === undefined) errors.push({ row: 1, message: `Falta la columna "${IMPORT_COLUMNS.find(([key]) => key === required)[1]}".` })
  }
  if (errors.length) return { products: [], errors, rowCount: rows.length - 1 }

  const existing = new Set(existingNames.map(fold))
  const byName = new Map()
  rows.slice(1).forEach((cells, offset) => {
    const rowNumber = offset + 2
    const get = (field) => columnIndex[field] === undefined ? '' : clean(cells[columnIndex[field]])
    const fail = (message) => errors.push({ row: rowNumber, message })
    const name = get('name')
    if (!name) return fail('Falta el nombre.')
    if (name.length > 80) return fail('El nombre pasa de 80 caracteres.')
    const key = fold(name)
    if (existing.has(key)) return fail(`"${name}" ya existe en tus productos.`)
    const category = get('category')
    if (!category) return fail('Falta la categoría.')
    const price = parseImportNumber(get('price'))
    if (!(price > 0)) return fail('El precio debe ser un número mayor que cero.')
    const variantPriceText = get('variantPrice')
    const variantPrice = variantPriceText ? parseImportNumber(variantPriceText) : null
    if (variantPrice !== null && !(variantPrice > 0)) return fail('El precio de la variante debe ser mayor que cero.')
    const barcode = get('barcode').replace(/\s+/g, '')
    if (barcode && !/^[0-9A-Za-z\-.]{3,64}$/.test(barcode)) return fail('El código de barras solo lleva números y letras (3 a 64).')
    const attributes = [attributeFromName(get('attribute1')), attributeFromName(get('attribute2'))].filter(Boolean)
    const values = [get('value1'), get('value2')]
    if (attributes.length === 2 && attributes[0].key !== 'custom' && attributes[0].key === attributes[1].key) return fail('Las dos características son iguales.')
    if (attributes.some((_, index) => !values[index])) return fail('Cada característica necesita su valor.')

    let product = byName.get(key)
    if (!product) {
      product = { name, brand: get('brand'), category, sale_price: price, attributes, variants: [], firstRow: rowNumber, keys: new Set(), codes: new Set() }
      byName.set(key, product)
    } else if (JSON.stringify(product.attributes) !== JSON.stringify(attributes)) {
      return fail(`"${name}" tiene características distintas a la fila ${product.firstRow}.`)
    }
    const variantKey = values.slice(0, attributes.length).map(fold).join('\u001f')
    if (product.keys.has(variantKey)) return fail(`Variante repetida de "${name}".`)
    if (barcode && product.codes.has(barcode)) return fail(`Código de barras repetido en "${name}".`)
    if (product.variants.length >= MAX_PRODUCT_VARIANTS) return fail(`"${name}" pasa de ${MAX_PRODUCT_VARIANTS} variantes.`)
    product.keys.add(variantKey)
    if (barcode) product.codes.add(barcode)
    product.variants.push({
      value_1: attributes[0] ? values[0].slice(0, 40) : null,
      value_2: attributes[1] ? values[1].slice(0, 40) : null,
      sale_price: variantPrice,
      sku: get('sku').slice(0, 60) || null,
      barcode: barcode || null,
    })
  })

  const products = [...byName.values()].map(({ name, brand, category, sale_price, attributes, variants }) => ({
    name, brand: brand.slice(0, 60) || null, category: category.slice(0, 60), sale_price, attributes, variants,
  }))
  if (products.length > MAX_IMPORT_PRODUCTS) errors.push({ row: 1, message: `El archivo trae ${products.length} productos; el máximo por vez es ${MAX_IMPORT_PRODUCTS}.` })
  return { products, errors, rowCount: rows.length - 1 }
}
