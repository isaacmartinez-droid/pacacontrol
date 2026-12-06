import { LoaderCircle } from 'lucide-react'
import { Outlet } from 'react-router-dom'
import { useFullData, usePacaData } from '../../context/PacaDataContext'

// Agrupa las pantallas que todavía leen de PacaDataContext. Con la API en Go,
// la descarga completa solo ocurre al entrar en una de ellas. Sin la API, los
// datos ya están cargados y esta ruta no hace nada.
export default function FullDataRoute() {
  const isReady = useFullData()
  const { error, refresh } = usePacaData()
  if (isReady) return <Outlet />
  return (
    <div className="grid min-h-[60vh] place-items-center px-5 text-center text-sm font-bold text-brand-900">
      {error
        ? <button type="button" onClick={() => refresh()} className="min-h-12 rounded-xl bg-brand-900 px-5 text-white">No se pudo cargar. Reintentar</button>
        : <p role="status"><LoaderCircle aria-hidden="true" className="mx-auto mb-3 animate-spin text-brand-700" size={28} />Cargando datos…</p>}
    </div>
  )
}
