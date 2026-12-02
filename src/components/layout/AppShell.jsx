import { CircleAlert, RefreshCw } from 'lucide-react'
import { Outlet } from 'react-router-dom'
import { usePacaData } from '../../context/PacaDataContext'
import BottomNavigation from './BottomNavigation'
import SidebarNavigation from './SidebarNavigation'
import AlertBanners from '../common/AlertBanners'

function AppShell() {
  const { error, isLoading, refresh } = usePacaData()

  return (
    <div className="app-shell relative overflow-x-hidden bg-cs-canvas lg:flex lg:overflow-visible">
      <SidebarNavigation />
      <main className="app-content min-w-0 flex-1">
        {error && (
          <div className="page-content pt-4">
            <div role="alert" className="flex flex-col gap-3 rounded-2xl bg-cs-danger-soft p-4 text-cs-danger sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <CircleAlert aria-hidden="true" className="mt-0.5 shrink-0" size={20} />
                <div>
                  <p className="text-sm font-extrabold">No pudimos cargar los datos de tu negocio.</p>
                  <p className="mt-1 break-words text-xs leading-5">{error}</p>
                </div>
              </div>
              <button
                type="button"
                disabled={isLoading}
                onClick={refresh}
                className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-2xl bg-cs-surface px-4 text-[13px] font-bold ring-1 ring-cs-line disabled:opacity-60"
              >
                <RefreshCw aria-hidden="true" className={isLoading ? 'animate-spin' : ''} size={15} />
                Reintentar
              </button>
            </div>
          </div>
        )}
        <Outlet />
      </main>
      <BottomNavigation />
      <AlertBanners />
    </div>
  )
}

export default AppShell
