import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCsv, buildExportFiles, buildZip, cellValue, headerFor } from './dataExport.js'

test('el CSV lleva BOM, encabezados en español y escapa comas y comillas', () => {
  const csv = buildCsv([{ name: 'Ana, "la flaca"', amount: 150.5, is_priority: true, notes: null }])
  assert.ok(csv.startsWith('\uFEFF'))
  const [header, row] = csv.slice(1).trim().split('\r\n')
  assert.equal(header, 'Nombre,Monto,Prioritario,Notas')
  assert.equal(row, '"Ana, ""la flaca""",150.5,Sí,')
})

test('las fechas salen legibles en hora de Nicaragua', () => {
  assert.equal(cellValue('sold_at', '2026-12-06T20:30:00Z'), '2026-12-06 14:30')
  assert.equal(cellValue('purchase_date', '2026-12-01'), '2026-12-01')
  assert.equal(cellValue('vocabulary', { a: 1 }), '{"a":1}')
  assert.equal(headerFor('algo_nuevo'), 'Algo nuevo')
})

test('el zip contiene un CSV por tabla con datos, datos.json y LEEME', () => {
  const data = { format: 'controlshop-export', tables: { sales: [{ id: 1, total: 100 }], customers: [], bales: [{ id: 2 }] } }
  const files = buildExportFiles(data)
  assert.deepEqual(files.map((f) => f.name), ['compras.csv', 'ventas.csv', 'datos.json', 'LEEME.txt'])
  const zip = Buffer.from(buildZip(files))
  assert.equal(zip.readUInt32LE(0), 0x04034b50)
  // Lee la primera entrada: nombre y contenido sin compresión.
  const nameLength = zip.readUInt16LE(26)
  const size = zip.readUInt32LE(18)
  assert.equal(zip.toString('utf8', 30, 30 + nameLength), 'compras.csv')
  assert.match(zip.toString('utf8', 30 + nameLength, 30 + nameLength + size), /ID/)
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50)
  assert.equal(zip.readUInt16LE(zip.length - 12), 4)
})
