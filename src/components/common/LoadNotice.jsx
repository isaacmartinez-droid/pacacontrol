import { LoaderCircle, RefreshCw } from 'lucide-react'
import { usePacaData } from '../../context/PacaDataContext'

// Carga o fallo de una sección que lee de la API. Si el marco de la app ya
// muestra un error general, no lo repite.
export default function LoadNotice({ error, onRetry, label = 'Cargando…' }) {
  const { error: generalError } = usePacaData()
  if (!error) {
    return <p role="status" className="flex items-center gap-2 rounded-3xl bg-cs-surface p-5 text-[15px] font-semibold text-cs-muted shadow-cs-card"><LoaderCircle aria-hidden="true" className="animate-spin" size={18} />{label}</p>
  }
  if (generalError) return null
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-cs-danger-soft p-4 text-sm font-semibold text-cs-danger">
      <span>{error.message}</span>
      <button type="button" onClick={onRetry} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-cs-surface px-4 font-bold text-cs-ink ring-1 ring-cs-line"><RefreshCw aria-hidden="true" size={16} />Reintentar</button>
    </div>
  )
}
