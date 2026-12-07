import { useMemo, useState } from 'react'
import { ExternalLink, LoaderCircle, LogOut, ShieldCheck } from 'lucide-react'
import { Outlet } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { normalizePortalUrl } from '../../utils/portalUrl'

function BusinessAccountRoute() {
  const { isAdmin, signOut } = useAuth()
  const [isSigningOut, setIsSigningOut] = useState(false)
  const adminPortalUrl = useMemo(
    () => normalizePortalUrl(import.meta.env.VITE_ADMIN_APP_URL),
    [],
  )

  // Solo una cuenta administradora llega a este aviso. No se redirige sola:
  // la persona decide si abrir el portal interno o entrar con un negocio.
  if (!isAdmin) return <Outlet />

  return (
    <main className="grid min-h-dvh place-items-center bg-cs-canvas px-4 py-8 text-cs-ink">
      <section className="w-full max-w-md rounded-3xl bg-cs-surface p-6 text-center shadow-cs-card sm:p-8">
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-cs-panel text-white">
          <ShieldCheck aria-hidden="true" size={26} />
        </span>
        <h1 className="mt-5 text-2xl font-extrabold">Esta es una cuenta administrativa</h1>
        <p className="mt-3 text-[15px] leading-6 text-cs-muted">
          Para usar la aplicación del negocio, cierra sesión y entra con una cuenta de negocio. La administración se hace en su propio portal, que pedirá tus credenciales.
        </p>

        {adminPortalUrl ? (
          <a href={adminPortalUrl} className="auth-primary mt-6 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover">
            <ExternalLink aria-hidden="true" size={18} />
            Abrir portal administrativo
          </a>
        ) : (
          <p role="alert" className="mt-6 rounded-2xl bg-amber-50 p-4 text-sm font-bold leading-6 text-amber-900">
            El portal administrativo todavía no está configurado en este entorno.
          </p>
        )}

        <button
          type="button"
          disabled={isSigningOut}
          onClick={async () => {
            setIsSigningOut(true)
            try { await signOut() } finally { setIsSigningOut(false) }
          }}
          className="summary-card mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm font-bold text-cs-muted hover:bg-cs-sunken disabled:opacity-60"
        >
          {isSigningOut ? <LoaderCircle className="animate-spin" size={18} /> : <LogOut aria-hidden="true" size={18} />}
          Cerrar sesión y entrar con otra cuenta
        </button>
      </section>
    </main>
  )
}

export default BusinessAccountRoute
