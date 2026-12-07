import { useEffect, useRef } from 'react'
import { Navigate, Outlet } from 'react-router-dom'
import { useAuth } from '../../src/context/AuthContext'
import { markAdminAccessDenied } from '../../src/utils/adminSession'

function Status({ children }) {
  return <main className="grid min-h-dvh place-items-center bg-slate-950 px-4 text-center text-sm font-bold text-white">{children}</main>
}

// Va antes de ProtectedRoute: una cuenta de negocio nunca ve pantallas,
// enlaces ni avisos del portal interno. Se cierra su sesión y vuelve al acceso
// con un mensaje genérico.
function AdminOnlyRoute() {
  const { isAdmin, isConfigured, isLoading, isProfileLoading, profile, profileError, refreshProfile, signOut, user } = useAuth()
  // Solo se decide con el perfil de este usuario ya cargado: entre la lectura
  // de la sesión y la carga del perfil hay un instante sin datos.
  const hasOwnProfile = Boolean(user && profile?.id === user.id)
  const isDenying = Boolean(hasOwnProfile && !isLoading && !isProfileLoading && !profileError && !isAdmin)
  const deniedRef = useRef(false)

  useEffect(() => {
    if (!isDenying || deniedRef.current) return
    deniedRef.current = true
    markAdminAccessDenied()
    signOut().catch(() => {}).finally(() => { deniedRef.current = false })
  }, [isDenying, signOut])

  if (!isConfigured || (!isLoading && !user)) return <Navigate to="/acceder" replace />
  if (isLoading || isProfileLoading || (!profileError && !hasOwnProfile)) return <Status>Verificando acceso administrativo…</Status>
  if (profileError) {
    return (
      <Status>
        <span>
          No fue posible verificar el acceso. Revisa tu conexión.
          <button type="button" onClick={refreshProfile} className="mt-4 block w-full rounded-xl bg-white px-4 py-3 text-sm font-extrabold text-slate-950">Reintentar</button>
        </span>
      </Status>
    )
  }
  if (!isAdmin) return <Status>Cerrando sesión…</Status>
  return <Outlet />
}

export default AdminOnlyRoute
