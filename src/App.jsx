import { useEffect } from 'react'
import { Outlet, Route, Routes } from 'react-router-dom'
import ProtectedRoute from './components/auth/ProtectedRoute'
import BusinessAccountRoute from './components/auth/BusinessAccountRoute'
import BusinessOnboardingGate from './components/auth/BusinessOnboardingGate'
import CommercialStatusBanner from './components/auth/CommercialStatusBanner'
import SupportAccessNotice from './components/auth/SupportAccessNotice'
import DemoBanner from './components/common/DemoBanner'
import { isDemoMode } from './lib/demoMode'
import AppShell from './components/layout/AppShell'
import ScrollManager from './components/layout/ScrollManager'
import lazyPage from './components/layout/lazyPage'
import { AlertsProvider } from './context/AlertsContext'
import { PacaDataProvider } from './context/PacaDataContext'
import DashboardPage from './pages/DashboardPage'

// Inicio va en el archivo principal; las demás se descargan al abrirlas.
const AuthPage = lazyPage(() => import('./pages/AuthPage'))
const BalesPage = lazyPage(() => import('./pages/BalesPage'))
const CustomersPage = lazyPage(() => import('./pages/CustomersPage'))
const CustomerDetailPage = lazyPage(() => import('./pages/CustomerDetailPage'))
const CustomerStatementPage = lazyPage(() => import('./pages/CustomerStatementPage'))
const SaleReceiptPage = lazyPage(() => import('./pages/SaleReceiptPage'))
const DamagedProductsPage = lazyPage(() => import('./pages/DamagedProductsPage'))
const ExpensesPage = lazyPage(() => import('./pages/ExpensesPage'))
const CashReconciliationPage = lazyPage(() => import('./pages/CashReconciliationPage'))
const HistoryPage = lazyPage(() => import('./pages/HistoryPage'))
const InventoryPage = lazyPage(() => import('./pages/InventoryPage'))
const LegalPage = lazyPage(() => import('./pages/LegalPage'))
const MorePage = lazyPage(() => import('./pages/MorePage'))
const NewBalePage = lazyPage(() => import('./pages/NewBalePage'))
const NewCustomerPage = lazyPage(() => import('./pages/NewCustomerPage'))
const NewSalePage = lazyPage(() => import('./pages/NewSalePage'))
const NotFoundPage = lazyPage(() => import('./pages/NotFoundPage'))
const ReportsPage = lazyPage(() => import('./pages/ReportsPage'))
const SalesPage = lazyPage(() => import('./pages/SalesPage'))
const AlertsPage = lazyPage(() => import('./pages/AlertsPage'))
const BusinessPreferencesPage = lazyPage(() => import('./pages/BusinessPreferencesPage'))
const SettingsPage = lazyPage(() => import('./pages/SettingsPage'))
const BusinessOnboardingPage = lazyPage(() => import('./pages/BusinessOnboardingPage'))
const EditBalePage = lazyPage(() => import('./pages/EditBalePage'))
const EditCustomerPage = lazyPage(() => import('./pages/EditCustomerPage'))
const EditSalePage = lazyPage(() => import('./pages/EditSalePage'))
const ActivateAccountPage = lazyPage(() => import('./pages/ActivateAccountPage'))
const ResetPasswordPage = lazyPage(() => import('./pages/ResetPasswordPage'))
const LegacyExportPage = lazyPage(() => import('./pages/LegacyExportPage'))
const GettingStartedPage = lazyPage(() => import('./pages/GettingStartedPage'))
const ProductIntroductionPage = lazyPage(() => import('./pages/ProductIntroductionPage'))
const ProductsPage = lazyPage(() => import('./pages/ProductsPage'))
const PaymentPage = lazyPage(() => import('./pages/PaymentPage'))

function StoreDataShell() {
  return (
    <PacaDataProvider>
      <Outlet />
    </PacaDataProvider>
  )
}

function StoreShell() {
  // Con la app ya en pantalla, deja lista la venta para abrirla al instante.
  useEffect(() => {
    if (navigator.connection?.saveData) return undefined
    const timer = window.setTimeout(() => {
      NewSalePage.preload().catch(() => {})
      SalesPage.preload().catch(() => {})
    }, 2000)
    return () => window.clearTimeout(timer)
  }, [])
  if (isDemoMode) return <AlertsProvider><DemoBanner /><AppShell /></AlertsProvider>
  return <AlertsProvider><CommercialStatusBanner /><SupportAccessNotice /><AppShell /></AlertsProvider>
}

function App() {
  return (
    <>
    <ScrollManager />
    <Routes>
      <Route path="acceder" element={<AuthPage />} />
      <Route path="bienvenida/:token" element={<ActivateAccountPage />} />
      <Route path="activar" element={<ActivateAccountPage />} />
      <Route path="restablecer/:token" element={<ResetPasswordPage />} />
      <Route path="traer-datos" element={<LegacyExportPage />} />
      <Route path="legal" element={<LegalPage />} />
      <Route element={<ProtectedRoute />}>
        <Route element={<BusinessAccountRoute />}>
          <Route element={<StoreDataShell />}>
            <Route path="configurar-negocio" element={<BusinessOnboardingPage />} />
            <Route element={<BusinessOnboardingGate />}>
              <Route path="recorrido-inicial" element={<ProductIntroductionPage />} />
              <Route element={<StoreShell />}>
                <Route index element={<DashboardPage />} />
                <Route path="ventas" element={<SalesPage />} />
                <Route path="ventas/nueva" element={<NewSalePage />} />
                <Route path="ventas/:saleId/editar" element={<EditSalePage />} />
                <Route path="ventas/:saleId/recibo" element={<SaleReceiptPage />} />
                <Route path="clientes/nuevo" element={<NewCustomerPage />} />
                <Route path="clientes" element={<CustomersPage />} />
                <Route path="clientes/:customerId" element={<CustomerDetailPage />} />
                <Route path="clientes/:customerId/estado-de-cuenta" element={<CustomerStatementPage />} />
                <Route path="clientes/:customerId/editar" element={<EditCustomerPage />} />
                <Route path="inventario" element={<InventoryPage />} />
                <Route path="pacas" element={<BalesPage />} />
                <Route path="pacas/nueva" element={<NewBalePage />} />
                <Route path="pacas/:baleId/editar" element={<EditBalePage />} />
                <Route path="productos" element={<ProductsPage />} />
                <Route path="productos/:productId" element={<ProductsPage />} />
                <Route path="gastos" element={<ExpensesPage />} />
                <Route path="historial" element={<HistoryPage />} />
                <Route path="mas" element={<MorePage />} />
                <Route path="alertas" element={<AlertsPage />} />
                <Route path="caja" element={<CashReconciliationPage />} />
                <Route path="productos-danados" element={<DamagedProductsPage />} />
                <Route path="reportes" element={<ReportsPage />} />
                <Route path="primeros-pasos" element={<GettingStartedPage />} />
                <Route path="preferencias" element={<BusinessPreferencesPage />} />
                <Route path="ajustes" element={<SettingsPage />} />
                <Route path="pagar" element={<PaymentPage />} />
                <Route path="*" element={<NotFoundPage />} />
              </Route>
            </Route>
          </Route>
        </Route>
      </Route>
    </Routes>
    </>
  )
}

export default App
