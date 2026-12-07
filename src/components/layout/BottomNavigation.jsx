import { ClipboardList, Grid2X2, Home, Package, Plus } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { isNavigationItemActive } from './navigation'
import { usePacaData } from '../../context/PacaDataContext'
import { getBusinessTerms } from '../../utils/businessProfile'

// Barra flotante del teléfono: el + central abre la venta desde cualquier pantalla.
// Clientes vive en "Más" en el teléfono; el menú lateral de computadora lo mantiene.
function getBottomItems(purchasePlural) {
  return {
    left: [
      { label: 'Inicio', to: '/', icon: Home, matches: ['/'] },
      { label: purchasePlural, to: '/pacas', icon: Package, matches: ['/pacas'] },
    ],
    right: [
      { label: 'Pedidos', to: '/ventas', icon: ClipboardList, matches: ['/ventas'], exclude: ['/ventas/nueva'] },
      {
        label: 'Más',
        to: '/mas',
        icon: Grid2X2,
        matches: ['/mas', '/clientes', '/ajustes', '/preferencias', '/alertas', '/inventario', '/gastos', '/caja', '/historial', '/productos-danados', '/productos', '/reportes', '/primeros-pasos'],
      },
    ],
  }
}

function NavItem({ item, pathname }) {
  const Icon = item.icon
  const isActive = isNavigationItemActive(item, pathname) && !(item.exclude ?? []).some((path) => pathname.startsWith(path))
  return (
    <li className="flex justify-center">
      <Link
        to={item.to}
        aria-current={isActive ? 'page' : undefined}
        className={`bottom-nav-link flex min-h-12 w-full flex-col items-center justify-center gap-0.5 rounded-2xl text-xs font-semibold transition active:scale-95 ${isActive ? 'bg-cs-accent-soft text-cs-ink' : 'text-cs-muted hover:text-cs-ink'}`}
      >
        <Icon aria-hidden="true" size={22} strokeWidth={isActive ? 2.4 : 2} />
        <span className="max-w-full truncate px-1">{item.label}</span>
      </Link>
    </li>
  )
}

function BottomNavigation() {
  const { pathname } = useLocation()
  const { data } = usePacaData()
  const { left, right } = getBottomItems(getBusinessTerms(data.businessProfile).purchasePlural)

  // En los formularios (venta, compra, cliente) y sus ediciones la pantalla tiene su propia barra fija con el total y el botón de registrar.
  if (/^\/(ventas|pacas|clientes)\/(nueva|nuevo|[^/]+\/editar)$/.test(pathname) || /^\/productos\/[^/]+$/.test(pathname)) return null

  return (
    <nav aria-label="Navegación principal" className="bottom-navigation fixed inset-x-3 z-50 lg:hidden">
      <ul className="grid h-[4.25rem] grid-cols-5 items-center rounded-[2rem] bg-cs-surface px-2 shadow-[0_12px_32px_rgba(11,27,58,0.18)] ring-1 ring-cs-line/60">
        {left.map((item) => <NavItem key={item.to} item={item} pathname={pathname} />)}
        <li className="flex justify-center">
          <Link
            to="/ventas/nueva"
            aria-label="Nueva venta"
            aria-current={pathname === '/ventas/nueva' ? 'page' : undefined}
            className="bottom-nav-link -mt-7 grid size-[3.75rem] place-items-center rounded-full bg-cs-accent text-white shadow-[0_12px_28px_rgba(10,119,120,0.35)] ring-4 ring-cs-canvas transition hover:bg-cs-accent-hover active:scale-95"
          >
            <Plus aria-hidden="true" size={28} strokeWidth={2.6} />
          </Link>
        </li>
        {right.map((item) => <NavItem key={item.to} item={item} pathname={pathname} />)}
      </ul>
    </nav>
  )
}

export default BottomNavigation
