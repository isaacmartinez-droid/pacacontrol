import { CircleAlert, LoaderCircle, RefreshCw } from 'lucide-react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { usePacaData } from '../../context/PacaDataContext'

export default function BusinessOnboardingGate() {
  const { data, error, isLoading, refresh } = usePacaData()
  const location = useLocation()

  if (isLoading && !data.businessProfile) {
    return (
      <div role="status" className="grid min-h-dvh place-items-center bg-cs-canvas px-5 text-center">
        <div><LoaderCircle aria-hidden="true" className="mx-auto animate-spin text-cs-accent" size={30} /><p className="mt-3 text-[15px] font-semibold text-cs-muted">Preparando tu espacio…</p></div>
      </div>
    )
  }

  if (!data.businessProfile) {
    return (
      <div className="grid min-h-dvh place-items-center bg-cs-canvas px-5 text-cs-ink">
        <div role="alert" className="w-full max-w-md rounded-3xl bg-cs-surface p-6 text-center shadow-cs-card">
          <CircleAlert aria-hidden="true" className="mx-auto text-cs-danger" size={30} />
          <h1 className="mt-4 text-xl font-extrabold">No pudimos cargar la configuración</h1>
          <p className="mt-2 text-[15px] leading-6 text-cs-muted">{error || 'No encontramos el perfil de este negocio.'}</p>
          <button type="button" onClick={() => refresh()} className="auth-primary mt-5 inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover">
            <RefreshCw aria-hidden="true" size={17} />Reintentar

          </button>
        </div>
      </div>
    )
  }

  if (data.businessProfile.onboardingStatus !== 'completed') {
    return <Navigate to="/configurar-negocio" replace state={{ from: location.pathname }} />
  }

  return <Outlet />
}
