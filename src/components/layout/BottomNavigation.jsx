import { Link, useLocation } from 'react-router-dom'
import { isNavigationItemActive, getNavigationItems } from './navigation'
import { usePacaData } from '../../context/PacaDataContext'
import { getBusinessTerms } from '../../utils/businessProfile'

function BottomNavigation() {
  const { pathname } = useLocation()
  const { data } = usePacaData()
  const navigationItems = getNavigationItems(getBusinessTerms(data.businessProfile).purchasePlural)

  return (
    <nav
      aria-label="Navegación principal"
      className="bottom-navigation fixed inset-x-0 bottom-0 z-50 border-t border-slate-200/80 bg-white/95 px-2 pt-2 shadow-nav backdrop-blur-lg lg:hidden"
    >
      <ul className="grid grid-cols-5 items-end">
        {navigationItems.map((item) => {
          const Icon = item.icon
          const isActive = isNavigationItemActive(item, pathname)

          return (
            <li key={item.label} className="flex justify-center">
              <Link
                to={item.to}
                aria-current={isActive ? 'page' : undefined}
                className={
                  // El acceso destacado conserva su forma elevada, pero solo se
                  // ve oscuro cuando es la pantalla actual.
                  item.featured
                    ? `group -mt-6 flex min-h-16 w-[4.5rem] flex-col items-center justify-center gap-1 rounded-2xl text-[0.69rem] font-semibold shadow-lg transition active:scale-95 ${
                        isActive
                          ? 'bg-brand-900 text-white shadow-brand-900/20 hover:bg-brand-800'
                          : 'bg-brand-100 text-brand-900 shadow-brand-900/10 ring-1 ring-brand-200 hover:bg-brand-200'
                      }`
                    : `flex min-h-14 w-full flex-col items-center justify-center gap-1 rounded-xl text-[0.69rem] font-semibold transition active:scale-95 ${
                        isActive
                          ? 'text-brand-800'
                          : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700'
                      }`
                }
              >
                <Icon
                  aria-hidden="true"
                  size={item.featured ? 25 : 21}
                  strokeWidth={isActive ? 2.5 : 2}
                />
                <span>{item.label}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

export default BottomNavigation
