import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import DataExportCard from '../common/DataExportCard'
import LegalConsentGate from './LegalConsentGate'

function ProtectedRoute() {
  const {
    hasAcceptedCurrentLegal,
    isAccessActive,
    isConfigured,
    isLoading,
    isProfileLoading,
    profileError,
    refreshProfile,
    user,
  } = useAuth()
  const location = useLocation()

  if (!isConfigured) {
    return <Navigate to="/acceder" replace state={{ from: location.pathname }} />
  }

  if (isLoading) {
    return (
      <div role="status" className="grid min-h-dvh place-items-center bg-cs-canvas px-4 text-center text-[15px] font-semibold text-cs-muted">
        Cargando tu negocio…
      </div>
    )
  }

  if (!user) {
    return <Navigate to="/acceder" replace state={{ from: location.pathname }} />
  }

  if (isProfileLoading) {
    return (
      <div role="status" className="grid min-h-dvh place-items-center bg-cs-canvas px-4 text-center text-[15px] font-semibold text-cs-muted">
        Verificando tu acceso…
      </div>
    )
  }

  if (profileError) {
    return (
      <div className="grid min-h-dvh place-items-center bg-cs-canvas px-4">
        <div role="alert" className="max-w-md rounded-3xl bg-cs-surface p-6 text-center shadow-cs-card">
          <h1 className="text-xl font-extrabold text-cs-ink">No pudimos verificar tu cuenta</h1>
          <p className="mt-2 text-[15px] leading-6 text-cs-muted">{profileError}</p>
          <button type="button" onClick={refreshProfile} className="mt-5 min-h-12 rounded-2xl bg-cs-accent px-5 text-[15px] font-bold text-white hover:bg-cs-accent-hover">Reintentar</button>
        </div>
      </div>
    )
  }

  if (!isAccessActive) {
    return (
      <div className="grid min-h-dvh place-items-center bg-cs-canvas px-4 py-8">
        <div className="w-full max-w-md space-y-4">
          <div className="rounded-3xl bg-cs-surface p-6 text-center shadow-cs-card">
            <h1 className="text-xl font-extrabold text-cs-ink">Acceso pausado</h1>
            <p className="mt-2 text-[15px] leading-6 text-cs-muted">
              Esta cuenta está suspendida o cerrada. Contacta al administrador para revisar pagos, condiciones del servicio o reactivación. Tus datos siguen siendo tuyos: puedes descargarlos cuando quieras.
            </p>
          </div>
          <DataExportCard />
        </div>
      </div>
    )
  }

  if (!hasAcceptedCurrentLegal) return <LegalConsentGate />

  return <Outlet />
}

export default ProtectedRoute
