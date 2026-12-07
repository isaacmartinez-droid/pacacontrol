import { CircleAlert, CircleCheck, Download, LoaderCircle, Share2 } from 'lucide-react'
import { useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { buildExportFiles, buildZip, exportCounts, fetchMyData } from '../../lib/dataExport'
import { friendlyErrorMessage } from '../../utils/errorMessages'

function todayStamp() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Managua' }).format(new Date())
}

// "Descargar mis datos": funciona aunque la cuenta esté pausada.
function DataExportCard({ className = '' }) {
  const [status, setStatus] = useState('idle')
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)

  async function prepare() {
    setStatus('working')
    setError('')
    try {
      if (!supabase) throw new Error('No hay conexión con el servidor.')
      const data = await fetchMyData(supabase)
      const zip = buildZip(buildExportFiles(data))
      const file = new File([zip], `controlshop-mis-datos-${todayStamp()}.zip`, { type: 'application/zip' })
      download(file)
      setResult({ file, counts: exportCounts(data), canShare: Boolean(navigator.canShare?.({ files: [file] })) })
      setStatus('done')
    } catch (nextError) {
      setError(friendlyErrorMessage(nextError, 'No pudimos preparar tus datos. Intenta de nuevo.'))
      setStatus('idle')
    }
  }

  function download(file) {
    const url = URL.createObjectURL(file)
    const anchor = Object.assign(document.createElement('a'), { href: url, download: file.name })
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  async function share() {
    try { await navigator.share({ files: [result.file], title: 'Mis datos de ControlShop' }) } catch { /* cancelado */ }
  }

  return (
    <section aria-labelledby="data-export-title" className={`rounded-3xl bg-cs-surface p-5 shadow-cs-card ${className}`}>
      <h2 id="data-export-title" className="text-[17px] font-bold text-cs-ink">Descargar mis datos</h2>
      <p className="mt-1 text-[13px] leading-5 text-cs-muted">Llévate tus ventas, compras, clientes, gastos e inventario. Se descarga un archivo .zip con tablas que se abren en Excel o Google Sheets.</p>
      {status === 'done' && result && (
        <p role="status" className="mt-3 flex gap-2 rounded-2xl bg-cs-success-soft p-3 text-sm font-semibold text-cs-success">
          <CircleCheck aria-hidden="true" className="shrink-0" size={18} />
          Listo: {result.counts.ventas} ventas, {result.counts.compras} compras, {result.counts.clientes} clientes y {result.counts.gastos} gastos.
        </p>
      )}
      {error && <p role="alert" className="mt-3 flex gap-2 rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger"><CircleAlert aria-hidden="true" className="shrink-0" size={18} />{error}</p>}
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <button type="button" onClick={prepare} disabled={status === 'working'} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-60">
          {status === 'working' ? <LoaderCircle aria-hidden="true" className="animate-spin" size={18} /> : <Download aria-hidden="true" size={18} />}
          {status === 'working' ? 'Preparando…' : status === 'done' ? 'Descargar otra vez' : 'Descargar mis datos'}
        </button>
        {status === 'done' && result?.canShare && (
          <button type="button" onClick={share} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl px-5 text-[15px] font-extrabold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft">
            <Share2 aria-hidden="true" size={18} />Enviar archivo
          </button>
        )}
      </div>
    </section>
  )
}

export default DataExportCard
