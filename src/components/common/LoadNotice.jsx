import { LoaderCircle, RefreshCw } from 'lucide-react'
import { usePacaData } from '../../context/PacaDataContext'

// Carga o fallo de una sección que lee de la API. Si el marco de la app ya
// muestra un error general, no lo repite.
export default function LoadNotice({ error, onRetry, label = 'Cargando…' }) {
  const { error: generalError } = usePacaData()
  if (!error) {
    return <p role="status" className="flex items-center gap-2 rounded-2xl bg-white p-5 text-sm font-semibold text-slate-600"><LoaderCircle aria-hidden="true" className="animate-spin" size={18} />{label}</p>
  }
  if (generalError) return null
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-coral-50 p-4 text-sm text-slate-800 ring-1 ring-coral-100">
      <span>{error.message}</span>
      <button type="button" onClick={onRetry} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-white px-4 font-bold ring-1 ring-coral-100"><RefreshCw aria-hidden="true" size={16} />Reintentar</button>
    </div>
  )
}
