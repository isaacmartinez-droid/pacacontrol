import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTableCsv, csvCell, exportFileName, formatExportDate, groupSalesByCustomer, sheetCell, tableTotals } from './listExport.js'

const columns = [
  { key: 'name', label: 'Cliente' },
  { key: 'date', label: 'Fecha', type: 'date' },
  { key: 'owed', label: 'Debe', type: 'money', total: true },
]

test('el nombre del archivo lleva el tipo y la fecha de Managua', () => {
  assert.equal(exportFileName('clientes', 'csv', new Date('2026-12-08T15:00:00Z')), 'clientes-2026-12-08.csv')
  // A las 2 a. m. UTC del 9 todavía es 8 en Managua.
  assert.equal(exportFileName('Estados de cuenta', 'csv', new Date('2026-12-09T02:00:00Z')), 'estados-de-cuenta-2026-12-08.csv')
  assert.equal(exportFileName('Pedidos por cobrar', 'csv', new Date('2026-01-02T18:00:00Z')), 'pedidos-por-cobrar-2026-01-02.csv')
})

test('las fechas se leen como día/mes/año', () => {
  assert.equal(formatExportDate('2026-12-08'), '08/12/2026')
  assert.equal(formatExportDate('2026-12-09T02:00:00Z'), '08/12/2026')
  assert.equal(formatExportDate(''), '')
})

test('los totales suman solo las columnas marcadas', () => {
  assert.deepEqual(tableTotals(columns, [{ owed: 100.255 }, { owed: '50' }, { owed: null }]), { owed: 150.26 })
  assert.equal(tableTotals([{ key: 'name', label: 'x' }], [{ name: 'a' }]), null)
})

test('el CSV trae BOM, montos como números, comillas y fila de total', () => {
  const csv = buildTableCsv(columns, [
    { name: 'Ana, "la del mercado"', date: '2026-12-01', owed: 1500.5 },
    { name: 'José', date: '2026-12-02', owed: 0 },
  ])
  assert.ok(csv.startsWith('﻿'))
  const lines = csv.slice(1).trim().split('\r\n')
  assert.deepEqual(lines, [
    'Cliente,Fecha,Debe',
    '"Ana, ""la del mercado""",01/12/2026,1500.5',
    'José,02/12/2026,0',
    'Total,,1500.5',
  ])
  assert.equal(buildTableCsv(columns, []).slice(1).trim(), 'Cliente,Fecha,Debe')
})

test('las celdas usan value() y formatean para la hoja', () => {
  const money = { key: 'm', type: 'money' }
  assert.equal(csvCell(money, 1234.567), '1234.57')
  assert.equal(sheetCell(money, 1234.567), 'C$1,235')
  assert.equal(sheetCell({ key: 'b' }, true), 'Sí')
  const csv = buildTableCsv([{ key: 'x', label: 'Doble', type: 'number', value: (row) => row.n * 2 }], [{ n: 2 }])
  assert.match(csv, /Doble\r\n4\r\n/)
})

test('agrupa pedidos por cliente y omite los sin cliente', () => {
  const groups = groupSalesByCustomer([{ id: 1, customerId: 'a' }, { id: 2 }, { id: 3, customerId: 'a' }, { id: 4, customerId: 'b' }])
  assert.deepEqual([...groups.keys()], ['a', 'b'])
  assert.equal(groups.get('a').length, 2)
})
