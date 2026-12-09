// Descargas de las pantallas de lista: un mismo "reporte" (columnas + filas)
// sirve para la hoja PDF y para el CSV que abre Excel.
import { escapeCsv } from '../lib/dataExport.js'
import { formatCurrency } from './currency.js'
import { getBusinessDateKey } from './dashboardFinancials.js'

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100

// clientes-2026-12-08.csv (fecha de Managua).
export function exportFileName(base, extension = 'csv', now = new Date()) {
  const slug = String(base).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'reporte'
  return `${slug}-${getBusinessDateKey(now)}.${extension}`
}

// 2026-12-08 o una fecha con hora → 08/12/2026.
export function formatExportDate(value) {
  if (!value) return ''
  const key = getBusinessDateKey(value)
  if (!key) return String(value)
  const [year, month, day] = key.split('-')
  return `${day}/${month}/${year}`
}

const valueOf = (column, row) => (column.value ? column.value(row) : row[column.key])

export function tableTotals(columns, rows) {
  if (!columns.some((column) => column.total)) return null
  return Object.fromEntries(columns.filter((column) => column.total).map((column) => [column.key, round2(rows.reduce((sum, row) => sum + (Number(valueOf(column, row)) || 0), 0))]))
}

// Valor para el CSV: montos y cantidades como números, fechas legibles.
export function csvCell(column, value) {
  if (value === null || value === undefined || value === '') return ''
  if (column.type === 'money' || column.type === 'number') return String(round2(value))
  if (column.type === 'date') return formatExportDate(value)
  if (typeof value === 'boolean') return value ? 'Sí' : 'No'
  return String(value)
}

// Texto para la hoja impresa.
export function sheetCell(column, value) {
  if (value === null || value === undefined || value === '') return column.type === 'money' ? formatCurrency(0) : ''
  if (column.type === 'money') return formatCurrency(value)
  if (column.type === 'number') return new Intl.NumberFormat('es-NI', { maximumFractionDigits: 2 }).format(Number(value) || 0)
  if (column.type === 'date') return formatExportDate(value)
  if (typeof value === 'boolean') return value ? 'Sí' : 'No'
  return String(value)
}

export function reportRows(columns, rows) {
  return rows.map((row) => columns.map((column) => valueOf(column, row)))
}

export function buildTableCsv(columns, rows) {
  const lines = [columns.map((column) => escapeCsv(column.label)).join(',')]
  for (const row of rows) lines.push(columns.map((column) => escapeCsv(csvCell(column, valueOf(column, row)))).join(','))
  const totals = tableTotals(columns, rows)
  if (totals && rows.length) {
    lines.push(columns.map((column, index) => escapeCsv(column.key in totals ? csvCell(column, totals[column.key]) : index === 0 ? 'Total' : '')).join(','))
  }
  return '﻿' + lines.join('\r\n') + '\r\n'
}

export function downloadCsv(fileName, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// Agrupa los pedidos por cliente para los estados de cuenta de todos.
export function groupSalesByCustomer(sales = []) {
  const groups = new Map()
  for (const sale of sales) {
    if (!sale.customerId) continue
    if (!groups.has(sale.customerId)) groups.set(sale.customerId, [])
    groups.get(sale.customerId).push(sale)
  }
  return groups
}
