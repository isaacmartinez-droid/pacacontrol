import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, FileSpreadsheet, FileText, LoaderCircle } from 'lucide-react'
import PrintSheet, { SheetHeader, SheetTotals, issuedToday } from '../print/PrintSheet'
import { usePacaData } from '../../context/PacaDataContext'
import { friendlyErrorMessage } from '../../utils/errorMessages'
import { buildTableCsv, downloadCsv, exportFileName, reportRows, sheetCell, tableTotals } from '../../utils/listExport'

// Botón "Descargar" del encabezado. `getReport()` devuelve lo que la persona
// está viendo, con su filtro y todas las filas (aunque la lista pagine):
// { title, fileBase, filterLabel, columns, rows, summary? }.
// `extraOptions`: [{ id, label, open: async () => ({ title, content }) }].
export default function DownloadMenu({ getReport, extraOptions = [] }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [sheet, setSheet] = useState(null)
  const ref = useRef(null)
  const { data } = usePacaData()
  const businessName = data.businessProfile?.businessName || 'Mi negocio'

  useEffect(() => {
    if (!open) return undefined
    const close = (event) => { if (!ref.current?.contains(event.target)) setOpen(false) }
    const escape = (event) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape) }
  }, [open])

  async function run(id, action) {
    setBusy(id)
    setError('')
    try { await action(); setOpen(false) }
    catch (cause) { setError(friendlyErrorMessage(cause, 'No pudimos preparar la descarga. Intenta otra vez.')) }
    finally { setBusy('') }
  }

  const options = [
    { id: 'pdf', label: 'PDF para imprimir', icon: FileText, action: async () => {
      const report = await getReport()
      setSheet({ title: report.title, content: <ReportTable report={report} businessName={businessName} /> })
    } },
    { id: 'csv', label: 'Excel (CSV)', icon: FileSpreadsheet, action: async () => {
      const report = await getReport()
      downloadCsv(exportFileName(report.fileBase), buildTableCsv(report.columns, report.rows))
    } },
    ...extraOptions.map((option) => ({ id: option.id, label: option.label, icon: option.icon ?? FileText, action: async () => setSheet(await option.open({ businessName })) })),
  ]

  return (
    <div ref={ref} className="relative print-hide">
      <button type="button" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((value) => !value)} className="topbar-button inline-flex h-12 items-center gap-1.5 rounded-full bg-cs-surface px-3.5 text-sm font-bold text-cs-ink shadow-cs-card transition hover:bg-cs-sunken active:scale-95">
        <Download aria-hidden="true" size={18} /><span>Descargar</span>
      </button>
      {open && (
        <div role="menu" aria-label="Descargar" className="absolute right-0 top-[calc(100%+0.5rem)] z-40 w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl bg-cs-surface p-1.5 text-cs-ink shadow-[0_12px_32px_rgba(11,27,58,0.18)] ring-1 ring-cs-line">
          {options.map(({ id, label, icon: Icon, action }) => (
            <button key={id} type="button" role="menuitem" disabled={Boolean(busy)} onClick={() => run(id, action)} className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] font-semibold hover:bg-cs-accent-soft disabled:opacity-60">
              {busy === id ? <LoaderCircle aria-hidden="true" size={18} className="animate-spin text-cs-accent" /> : <Icon aria-hidden="true" size={18} className="text-cs-accent" />}
              {busy === id ? 'Preparando…' : label}
            </button>
          ))}
          {error && <p role="alert" className="px-3 py-2 text-[13px] font-semibold text-cs-danger">{error}</p>}
        </div>
      )}
      {sheet && <SheetOverlay title={sheet.title} onClose={() => setSheet(null)}>{sheet.content}</SheetOverlay>}
    </div>
  )
}

// La hoja se abre encima de la pantalla; al imprimir se oculta la app entera.
export function SheetOverlay({ title, onClose, children }) {
  useEffect(() => {
    document.body.classList.add('has-print-overlay')
    const escape = (event) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', escape)
    return () => { document.body.classList.remove('has-print-overlay'); document.removeEventListener('keydown', escape) }
  }, [onClose])
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={title} className="print-overlay fixed inset-0 z-[70] overflow-y-auto bg-cs-canvas">
      <PrintSheet title={title} onClose={onClose}>{children}</PrintSheet>
    </div>,
    document.body,
  )
}

export function ReportTable({ report, businessName }) {
  const columns = report.columns.filter((column) => column.pdf !== false)
  const rows = reportRows(columns, report.rows)
  const totals = tableTotals(columns, report.rows)
  const numeric = (column) => column.type === 'money' || column.type === 'number'
  return (
    <>
      <SheetHeader businessName={businessName} documentTitle={report.title} issuedLabel={issuedToday()} lines={[['Filtro', report.filterLabel], ['Registros', String(report.rows.length)]]} />
      {rows.length === 0 ? <p className="py-4 text-[14px] text-[#4b5563]">No hay registros con este filtro.</p> : (
        <table className="mt-3 w-full border-collapse text-[12px] leading-4">
          <thead>
            <tr className="border-b-2 border-[#111827]">
              {columns.map((column) => <th key={column.key} scope="col" className={`px-1 py-1.5 font-bold ${numeric(column) ? 'text-right' : 'text-left'}`}>{column.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={report.rows[index].id ?? index} className="break-inside-avoid border-b border-[#e5e7eb]">
                {columns.map((column, position) => <td key={column.key} className={`px-1 py-1.5 align-top ${numeric(column) ? 'whitespace-nowrap text-right tabular-nums' : 'break-words'}`}>{sheetCell(column, row[position])}</td>)}
              </tr>
            ))}
          </tbody>
          {totals && (
            <tfoot>
              <tr className="border-t-2 border-[#111827] font-extrabold">
                {columns.map((column, index) => <td key={column.key} className={`px-1 py-1.5 ${numeric(column) ? 'whitespace-nowrap text-right tabular-nums' : ''}`}>{column.key in totals ? sheetCell(column, totals[column.key]) : index === 0 ? 'Total' : ''}</td>)}
              </tr>
            </tfoot>
          )}
        </table>
      )}
      {report.summary?.length > 0 && <SheetTotals rows={report.summary} />}
    </>
  )
}
