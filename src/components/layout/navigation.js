import { ClipboardList, Grid2X2, Home, Package, Shapes, Users } from 'lucide-react'

export function getNavigationItems(purchasePlural = 'Compras') { return [
  { label: 'Inicio', to: '/', icon: Home, matches: ['/'] },
  { label: purchasePlural, to: '/pacas', icon: Package, matches: ['/pacas'] },
  { label: 'Pedidos', to: '/ventas', icon: ClipboardList, featured: true, matches: ['/ventas'] },
  { label: 'Clientes', to: '/clientes', icon: Users, matches: ['/clientes'] },
  { label: 'Productos', to: '/productos', icon: Shapes, matches: ['/productos'] },
  {
    label: 'Más',
    to: '/mas',
    icon: Grid2X2,
    matches: ['/mas', '/ajustes', '/preferencias', '/alertas', '/inventario', '/gastos', '/productos-danados', '/reportes'],
  },
] }

export function isNavigationItemActive(item, pathname) {
  return item.matches.some((path) =>
    path === '/' ? pathname === '/' : pathname === path || pathname.startsWith(path + '/'),
  )
}
