import { LogOut, Plus, Store, UserRound } from 'lucide-react'
import { isDemoMode } from '../../lib/demoMode'
import { Link, useLocation } from 'react-router-dom'
import { isNavigationItemActive, getNavigationItems } from './navigation'
import { useAuth } from '../../context/AuthContext'
import { usePacaData } from '../../context/PacaDataContext'
import { getBusinessTerms } from '../../utils/businessProfile'

function SidebarNavigation() {
  const { pathname } = useLocation()
  const { user, signOut } = useAuth()
  const { data } = usePacaData()
  const username = user?.user_metadata?.username ?? user?.email?.split('@')[0]
  const businessName = data.businessProfile?.businessName || 'Mi negocio'
  const navigationItems = getNavigationItems(getBusinessTerms(data.businessProfile).purchasePlural)

  return (
    <aside className="sticky top-0 hidden h-dvh w-[4.75rem] shrink-0 flex-col bg-cs-panel px-3 py-5 text-white lg:flex xl:w-64 xl:px-4 xl:py-6">
      <Link to="/" aria-label={`${businessName}, inicio`} className="flex min-h-14 items-center justify-center gap-3 rounded-2xl focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#9cc3ff] xl:justify-start xl:px-2">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-white text-cs-panel">
          <Store aria-hidden="true" size={22} />
        </span>
        <span className="hidden min-w-0 xl:block">
          <span className="block truncate text-[17px] font-extrabold leading-6">{businessName}</span>
          <span className="block text-xs text-cs-on-panel-muted">ControlShop</span>
        </span>
      </Link>

      {/* Acción principal del negocio: vender, a un clic desde cualquier pantalla. */}
      <Link
        to="/ventas/nueva"
        aria-label="Nueva venta"
        title="Nueva venta"
        aria-current={pathname === '/ventas/nueva' ? 'page' : undefined}
        className="mt-6 flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-cs-accent px-2 text-[15px] font-extrabold text-white shadow-[0_10px_24px_rgba(10,119,120,0.35)] transition hover:bg-cs-accent-hover focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#9cc3ff] xl:px-4"
      >
        <Plus aria-hidden="true" size={20} strokeWidth={2.6} />
        <span className="hidden xl:inline">Nueva venta</span>
      </Link>

      <nav aria-label="Navegación principal" className="mt-6">
        <ul className="space-y-1.5">
          {navigationItems.map((item) => {
            const Icon = item.icon
            const isActive = isNavigationItemActive(item, pathname)
            return (
              <li key={item.label}>
                <Link
                  to={item.to}
                  aria-current={isActive ? 'page' : undefined}
                  aria-label={item.label}
                  title={item.label}
                  className={`relative flex min-h-12 items-center justify-center gap-3 rounded-2xl px-2 text-[15px] font-semibold transition focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#9cc3ff] xl:justify-start xl:px-3 ${isActive ? 'bg-white/12 text-white' : 'text-cs-on-panel-muted hover:bg-white/6 hover:text-white'}`}
                >
                  {isActive && <span aria-hidden="true" className="absolute inset-y-3 left-0 w-1 rounded-full bg-[#5fd0c9]" />}
                  <Icon aria-hidden="true" size={20} strokeWidth={isActive ? 2.4 : 2} />
                  <span className="hidden truncate xl:block">{item.label}</span>
                </Link>
              </li>
            )
          })}
        </ul>
      </nav>

      <div className="mt-auto border-t border-white/10 pt-4">
        <p className="hidden min-w-0 items-center gap-2 px-2 text-[13px] text-cs-on-panel-muted xl:flex">
          <UserRound aria-hidden="true" size={15} />
          <span className="truncate">{username}</span>
        </p>
        {!isDemoMode && <button type="button" onClick={signOut} aria-label="Cerrar sesión" title="Cerrar sesión" className="mt-2 flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl px-2 text-[13px] font-bold text-cs-on-panel-muted transition hover:bg-white/6 hover:text-white focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#9cc3ff] xl:justify-start xl:px-3">
          <LogOut aria-hidden="true" size={18} />
          <span className="hidden xl:inline">Cerrar sesión</span>
        </button>}
      </div>
    </aside>
  )
}

export default SidebarNavigation
