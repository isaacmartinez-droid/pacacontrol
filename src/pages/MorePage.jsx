import { useState } from 'react'
import { BarChart3, Bell, ChevronRight, CircleAlert, Compass, CreditCard, FileText, History, LoaderCircle, MessageCircle, LogOut, PackageSearch, PackageX, ReceiptText, Shapes, SlidersHorizontal, Users, Wallet } from 'lucide-react'
import { Link } from 'react-router-dom'
import PageHeader from '../components/common/PageHeader'
import { useAuth } from '../context/AuthContext'
import { isDemoMode } from '../lib/demoMode'
import { useAlerts } from '../context/AlertsContext'
import { usePacaData } from '../context/PacaDataContext'
import { getBusinessTerms } from '../utils/businessProfile'
import { friendlyErrorMessage } from '../utils/errorMessages'
import { SUPPORT_WHATSAPP_DISPLAY, whatsappUrl } from '../utils/support'

// Agrupado por tema. En el teléfono Clientes no está en la barra inferior: va primero.
const groups = (terms) => [
  {
    title: 'Ventas',
    items: [
      { title: 'Clientes', description: 'Contactos, compras y quién te debe', to: '/clientes', icon: Users },
    ],
  },
  {
    title: 'Mercadería',
    items: [
      { title: 'Productos', description: 'Tallas, colores y precios para comprar por unidad', to: '/productos', icon: Shapes },
      { title: 'Inventario', description: `${terms.inventoryUnitPlural} disponibles por categoría`, to: '/inventario', icon: PackageSearch },
      { title: 'Productos dañados', description: 'Lo que no se puede vender y por qué', to: '/productos-danados', icon: PackageX },
    ],
  },
  {
    title: 'Dinero',
    items: [
      { title: 'Gastos', description: 'Gastos pagados y metas mensuales', to: '/gastos', icon: ReceiptText },
      { title: 'Arqueo de caja', description: 'Efectivo esperado, contado y diferencia', to: '/caja', icon: Wallet },
      { title: 'Reportes', description: `Cierre diario y cómo va cada ${terms.purchaseSingularLower}`, to: '/reportes', icon: BarChart3 },
    ],
  },
  {
    title: 'Tu negocio',
    items: [
      { title: 'Alertas', description: 'Avisos y sus límites', to: '/alertas', icon: Bell, badge: 'alerts' },
      { title: 'Historial de cambios', description: `${terms.purchasePlural} en archivo y correcciones`, to: '/historial', icon: History },
      { title: 'Ajustes', description: 'Nombre, categorías y forma de trabajar', to: '/ajustes', icon: SlidersHorizontal },
      { title: 'Pagar mensualidad', description: 'Monto, datos para transferir y aviso de pago', to: '/pagar', icon: CreditCard },
      { title: 'Ayuda por WhatsApp', description: `Escríbenos al ${SUPPORT_WHATSAPP_DISPLAY}`, href: whatsappUrl('Hola, necesito ayuda con ControlShop.'), icon: MessageCircle },
      { title: 'Primeros pasos', description: 'Guía para registrar, vender y controlar', to: '/primeros-pasos', icon: Compass },
      { title: 'Términos y privacidad', description: 'Condiciones de uso y tus datos', to: '/legal', icon: FileText },
    ],
  },
]

// En computadora: tres paneles parejos de cuatro filas; la cuenta va en una franja abajo.
const desktopGroups = (terms) => {
  const all = Object.fromEntries(groups(terms).flatMap((g) => g.items).map((item) => [item.title, item]))
  const short = {
    Clientes: 'Contactos y quién te debe',
    Gastos: 'Gastos pagados y metas',
    'Arqueo de caja': 'Efectivo esperado y contado',
    Reportes: 'Cierre diario y resultados',
    Productos: 'Tallas, colores y precios',
    Inventario: `${terms.inventoryUnitPlural} por categoría`,
    'Productos dañados': 'Lo que no se puede vender',
    'Historial de cambios': 'Archivo y correcciones',
    Alertas: 'Avisos y sus límites',
    Ajustes: 'Nombre, categorías y más',
    'Primeros pasos': 'Guía para empezar',
    'Ayuda por WhatsApp': SUPPORT_WHATSAPP_DISPLAY,
  }
  const pick = (titles) => titles.map((t) => ({ ...all[t], description: short[t] }))
  return [
    { title: 'Ventas y dinero', items: pick(['Clientes', 'Gastos', 'Arqueo de caja', 'Reportes']) },
    { title: 'Mercadería', items: pick(['Productos', 'Inventario', 'Productos dañados', 'Historial de cambios']) },
    { title: 'Tu negocio', items: pick(['Alertas', 'Ajustes', 'Primeros pasos', 'Ayuda por WhatsApp']) },
  ]
}

function MorePage() {
  const { user, signOut } = useAuth()
  const { unreadCount } = useAlerts()
  const { data } = usePacaData()
  const terms = getBusinessTerms(data.businessProfile)
  const [isSigningOut, setIsSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState('')
  const username = user?.user_metadata?.username ?? user?.email?.split('@')[0]

  async function handleSignOut() {
    setIsSigningOut(true)
    setSignOutError('')
    try {
      await signOut()
    } catch (error) {
      setSignOutError(friendlyErrorMessage(error, 'No fue posible cerrar la sesión.'))
      setIsSigningOut(false)
    }
  }

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Más" />
      <div className="page-content pb-5 pt-3 md:pb-8">
        <nav aria-label="Módulos adicionales" className="grid grid-cols-1 items-start gap-5 lg:hidden">
          {groups(terms).map((group) => (
            <section key={group.title} aria-labelledby={`more-${group.title}`} className="flex flex-col">
              <h2 id={`more-${group.title}`} className="mb-2 px-1 text-xs font-bold uppercase tracking-[0.06em] text-cs-muted">{group.title}</h2>
              <ul className="divide-y divide-cs-line overflow-hidden rounded-3xl bg-cs-surface shadow-cs-card">
                {group.items.map((item) => {
                  const Icon = item.icon
                  const count = item.badge === 'alerts' ? unreadCount : 0
                  return (
                    <li key={item.to ?? item.href}>
                      <ItemLink item={item} className="summary-card flex min-h-[4.25rem] items-center gap-3 px-4 py-3 hover:bg-[#fbfcfd]">
                        <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-cs-accent-soft text-cs-on-accent-soft"><Icon aria-hidden="true" size={20} /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[15px] font-bold leading-6">{item.title}</span>
                          <span className="block text-[13px] leading-5 text-cs-muted">{item.description}</span>
                        </span>
                        {count > 0 && <span className="rounded-full bg-cs-danger px-2 py-0.5 text-xs font-bold tabular-nums text-white">{count}<span className="sr-only"> sin leer</span></span>}
                        <ChevronRight aria-hidden="true" className="shrink-0 text-cs-line-strong" size={18} />
                      </ItemLink>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}

          {!isDemoMode && <section aria-labelledby="more-account" className="flex flex-col">
            <h2 id="more-account" className="mb-2 px-1 text-xs font-bold uppercase tracking-[0.06em] text-cs-muted">Cuenta</h2>
            <div className="rounded-3xl bg-cs-surface p-4 shadow-cs-card">
              <div><p className="text-[13px] text-cs-muted">Sesión actual</p>
              <p className="truncate text-[15px] font-bold">{username}</p></div>
              <button type="button" disabled={isSigningOut} onClick={handleSignOut} className="summary-card mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm font-bold text-cs-danger ring-1 ring-cs-line hover:bg-cs-danger-soft disabled:opacity-60">
                {isSigningOut ? <LoaderCircle aria-hidden="true" className="animate-spin" size={18} /> : <LogOut aria-hidden="true" size={18} />}
                {isSigningOut ? 'Cerrando…' : 'Cerrar sesión'}
              </button>
              {signOutError && <p role="alert" className="mt-3 flex gap-2 text-sm font-semibold text-cs-danger"><CircleAlert aria-hidden="true" className="shrink-0" size={18} />{signOutError}</p>}
            </div>
          </section>}
        </nav>

        <div className="hidden lg:block">
          <nav aria-label="Módulos adicionales" className="grid grid-cols-3 gap-5">
            {desktopGroups(terms).map((group) => (
              <section key={group.title} aria-labelledby={`more-lg-${group.title}`} className="overflow-hidden rounded-3xl bg-cs-surface shadow-cs-card">
                <h2 id={`more-lg-${group.title}`} className="px-5 pb-2 pt-4 text-xs font-bold uppercase tracking-[0.06em] text-cs-muted">{group.title}</h2>
                <ul className="divide-y divide-cs-line border-t border-cs-line">
                  {group.items.map((item) => {
                    const Icon = item.icon
                    const count = item.badge === 'alerts' ? unreadCount : 0
                    return (
                      <li key={item.to ?? item.href}>
                        <ItemLink item={item} className="summary-card flex min-h-[4.5rem] items-center gap-3 px-5 py-3 hover:bg-[#fbfcfd]">
                          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-cs-accent-soft text-cs-on-accent-soft"><Icon aria-hidden="true" size={19} /></span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[15px] font-bold leading-6">{item.title}</span>
                            <span className="block truncate text-[13px] leading-5 text-cs-muted">{item.description}</span>
                          </span>
                          {count > 0 && <span className="rounded-full bg-cs-danger px-2 py-0.5 text-xs font-bold tabular-nums text-white">{count}<span className="sr-only"> sin leer</span></span>}
                          <ChevronRight aria-hidden="true" className="shrink-0 text-cs-line-strong" size={18} />
                        </ItemLink>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
          </nav>

          <div className="mt-5 flex items-center justify-between gap-4 border-t border-cs-line px-1 pt-4 text-sm">
            <div className="flex min-w-0 items-center gap-4">
              {!isDemoMode && <p className="min-w-0 truncate text-cs-muted">Sesión: <span className="font-bold text-cs-ink">{username}</span></p>}
              {!isDemoMode && <Link to="/pagar" className="shrink-0 font-bold text-cs-ink underline-offset-4 hover:underline">Pagar mensualidad</Link>}
              {!isDemoMode && <Link to="/ajustes" className="shrink-0 font-bold text-cs-ink underline-offset-4 hover:underline">Descargar mis datos</Link>}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Link to="/legal" className="inline-flex min-h-11 items-center rounded-2xl px-3 font-semibold text-cs-muted hover:bg-cs-surface hover:text-cs-ink">Términos y privacidad</Link>
              {!isDemoMode && <button type="button" disabled={isSigningOut} onClick={handleSignOut} className="summary-card inline-flex min-h-11 items-center gap-2 rounded-2xl px-4 font-bold text-cs-danger ring-1 ring-cs-line hover:bg-cs-danger-soft disabled:opacity-60">
                {isSigningOut ? <LoaderCircle aria-hidden="true" className="animate-spin" size={17} /> : <LogOut aria-hidden="true" size={17} />}
                {isSigningOut ? 'Cerrando…' : 'Cerrar sesión'}
              </button>}
            </div>
          </div>
          {signOutError && <p role="alert" className="mt-3 flex justify-end gap-2 text-sm font-semibold text-cs-danger"><CircleAlert aria-hidden="true" className="shrink-0" size={18} />{signOutError}</p>}
        </div>
      </div>
    </div>
  )
}

export default MorePage

// Los enlaces externos (WhatsApp) se abren aparte; los internos usan el router.
function ItemLink({ item, className, children }) {
  if (item.href) return <a href={item.href} target="_blank" rel="noreferrer" className={className}>{children}</a>
  return <Link to={item.to} className={className}>{children}</Link>
}
