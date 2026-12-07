// Arma el archivo de "Descargar mis datos": un .zip con un CSV por tabla
// (se abre en Excel o Google Sheets) y datos.json con todo completo.

export const EXPORT_TABLES = [
  ['business_profiles', 'negocio'],
  ['business_settings', 'configuracion'],
  ['categories', 'categorias'],
  ['customers', 'clientes'],
  ['bales', 'compras'],
  ['bale_inventory', 'inventario_de_compras'],
  ['bale_other_expense_items', 'gastos_de_compras'],
  ['products', 'productos'],
  ['product_variants', 'variantes'],
  ['damaged_products', 'danados'],
  ['sales', 'ventas'],
  ['sale_items', 'articulos_vendidos'],
  ['sale_item_allocations', 'origen_de_articulos'],
  ['sale_additional_payments', 'abonos'],
  ['expenses', 'gastos'],
  ['monthly_expense_commitments', 'gastos_fijos'],
  ['cash_reconciliations', 'arqueos'],
  ['business_history', 'historial'],
]

const HEADERS = {
  id: 'ID', name: 'Nombre', code: 'Código', phone: 'Teléfono', notes: 'Notas', concept: 'Concepto',
  amount: 'Monto', total: 'Total', quantity: 'Cantidad', category: 'Categoría', category_id: 'ID categoría',
  customer_id: 'ID cliente', bale_id: 'ID compra', sale_id: 'ID venta', product_id: 'ID producto',
  product_variant_id: 'ID variante', bale_inventory_id: 'ID inventario', sale_item_id: 'ID artículo',
  created_at: 'Creado', updated_at: 'Actualizado', sold_at: 'Fecha de venta', purchase_date: 'Fecha de compra',
  expense_date: 'Fecha del gasto', paid_at: 'Fecha de pago', payment_method: 'Método de pago',
  payment_status: 'Estado de pago', paid_amount: 'Pagado', delivery_status: 'Estado de entrega',
  fulfillment_method: 'Entrega', delivery_cost: 'Costo de envío', delivery_charge: 'Cobro de envío',
  purchase_cost: 'Costo de compra', acquisition_transport: 'Transporte', other_expenses: 'Otros gastos',
  received_quantity: 'Recibido', sold_quantity: 'Vendido', damaged_quantity: 'Dañado', unit_price: 'Precio unitario',
  unit_cost: 'Costo unitario', landed_unit_cost: 'Costo real unitario', price: 'Precio', sale_price: 'Precio de venta',
  is_archived: 'Archivado', is_priority: 'Prioritario', description: 'Descripción', entity_type: 'Tipo',
  action: 'Acción', business_name: 'Nombre del negocio', counted_amount: 'Contado', expected_amount: 'Esperado',
  difference: 'Diferencia', reconciliation_date: 'Fecha del arqueo', due_day: 'Día de pago', is_active: 'Activo',
}

const DATE_KEY = /(_at|_date)$/

export function headerFor(key) {
  return HEADERS[key] ?? key.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase())
}

function formatDate(value) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Managua', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(date).map((p) => [p.type, p.value]))
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour === '24' ? '00' : parts.hour}:${parts.minute}`
}

export function cellValue(key, value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'boolean') return value ? 'Sí' : 'No'
  if (typeof value === 'object') return JSON.stringify(value)
  if (typeof value === 'string' && DATE_KEY.test(key)) return formatDate(value)
  return String(value)
}

function escapeCsv(text) {
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function buildCsv(rows) {
  const keys = []
  for (const row of rows) for (const key of Object.keys(row)) if (!keys.includes(key)) keys.push(key)
  const lines = [keys.map((key) => escapeCsv(headerFor(key))).join(',')]
  for (const row of rows) lines.push(keys.map((key) => escapeCsv(cellValue(key, row[key]))).join(','))
  return '﻿' + lines.join('\r\n') + '\r\n'
}

// ZIP sin compresión (método "store"): suficiente para texto y sin dependencias.
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

export function buildZip(files, now = new Date()) {
  const encoder = new TextEncoder()
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()
  const chunks = []
  const central = []
  let offset = 0
  for (const { name, content } of files) {
    const nameBytes = encoder.encode(name)
    const data = typeof content === 'string' ? encoder.encode(content) : content
    const crc = crc32(data)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true)
    local.setUint16(8, 0, true); local.setUint16(10, dosTime, true); local.setUint16(12, dosDate, true)
    local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true)
    local.setUint16(26, nameBytes.length, true); local.setUint16(28, 0, true)
    chunks.push(new Uint8Array(local.buffer), nameBytes, data)
    const entry = new DataView(new ArrayBuffer(46))
    entry.setUint32(0, 0x02014b50, true); entry.setUint16(4, 20, true); entry.setUint16(6, 20, true)
    entry.setUint16(8, 0x0800, true); entry.setUint16(10, 0, true); entry.setUint16(12, dosTime, true)
    entry.setUint16(14, dosDate, true); entry.setUint32(16, crc, true); entry.setUint32(20, data.length, true)
    entry.setUint32(24, data.length, true); entry.setUint16(28, nameBytes.length, true)
    entry.setUint32(42, offset, true)
    central.push(new Uint8Array(entry.buffer), nameBytes)
    offset += 30 + nameBytes.length + data.length
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true)
  end.setUint32(12, centralSize, true); end.setUint32(16, offset, true)
  const parts = [...chunks, ...central, new Uint8Array(end.buffer)]
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let position = 0
  for (const part of parts) { out.set(part, position); position += part.length }
  return out
}

export function buildExportFiles(data) {
  const tables = data?.tables ?? {}
  const files = EXPORT_TABLES
    .filter(([table]) => tables[table]?.length)
    .map(([table, fileName]) => ({ name: `${fileName}.csv`, content: buildCsv(tables[table]) }))
  files.push({ name: 'datos.json', content: JSON.stringify(data, null, 2) })
  files.push({ name: 'LEEME.txt', content: 'Tus datos de ControlShop.\r\nCada archivo .csv se abre con Excel o Google Sheets.\r\ndatos.json tiene todo junto, para pasarlo a otro sistema.\r\n' })
  return files
}

export function exportCounts(data) {
  const tables = data?.tables ?? {}
  return {
    ventas: tables.sales?.length ?? 0,
    compras: tables.bales?.length ?? 0,
    clientes: tables.customers?.length ?? 0,
    gastos: tables.expenses?.length ?? 0,
  }
}

export async function fetchMyData(supabase) {
  const { data, error } = await supabase.rpc('export_my_data')
  if (error) throw error
  return data
}
