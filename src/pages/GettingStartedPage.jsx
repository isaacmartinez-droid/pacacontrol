import { ArrowRight, BarChart3, Bell, Check, ClipboardList, PackagePlus, ReceiptText, ScanLine, Shapes, SlidersHorizontal, UsersRound } from 'lucide-react'
import { Link } from 'react-router-dom'
import PageHeader from '../components/common/PageHeader'
import { usePacaData } from '../context/PacaDataContext'
import { useBusinessProgress } from '../hooks/useRecords'
import { getBusinessTerms } from '../utils/businessProfile'

function GuideStep({ number, icon: Icon, title, description, to, action, complete, isNext }) {
  return (
    <li className={`flex items-start gap-3 rounded-3xl p-4 sm:p-5 ${isNext ? 'bg-cs-surface shadow-cs-card ring-2 ring-cs-accent' : 'bg-cs-surface shadow-cs-card'}`}>
      <span className={`grid size-10 shrink-0 place-items-center rounded-full ${complete ? 'bg-cs-success-soft text-cs-success' : 'bg-cs-accent-soft text-cs-on-accent-soft'}`}>
        {complete ? <Check aria-label="Paso realizado" size={20} strokeWidth={3} /> : <Icon aria-hidden="true" size={19} />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold text-cs-muted">Paso {number}{complete ? ' · Listo' : isNext ? ' · Sigue este' : ''}</p>
        <h2 className="text-[15px] font-bold leading-6">{title}</h2>
        <p className="mt-0.5 text-[13px] leading-5 text-cs-muted">{description}</p>
        <Link to={to} className={isNext
          ? 'auth-primary mt-3 inline-flex min-h-11 items-center gap-2 rounded-2xl bg-cs-accent px-4 text-sm font-extrabold text-white hover:bg-cs-accent-hover'
          : 'summary-card mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-xl text-sm font-bold text-cs-accent'}>
          {action}<ArrowRight aria-hidden="true" size={16} />
        </Link>
      </div>
    </li>
  )
}

const tools = (terms) => [
  { to: '/gastos', icon: ReceiptText, title: 'Gastos y caja', description: 'Registra salidas y compara el efectivo esperado con lo contado.' },
  { to: '/reportes', icon: BarChart3, title: 'Reportes', description: `Cierre del día y cómo va cada ${terms.purchaseSingularLower}.` },
  { to: '/alertas', icon: Bell, title: 'Alertas', description: 'Existencias bajas, cobros pendientes y entregas atrasadas.' },
  { to: '/ajustes', icon: SlidersHorizontal, title: 'Ajustes', description: 'Cómo llamas a tus compras y productos.' },
]

export default function GettingStartedPage() {
  const { data } = usePacaData()
  const terms = getBusinessTerms(data.businessProfile)
  const progress = useBusinessProgress()
  const { hasPurchase, hasCustomer, hasSale, hasFollowUp } = progress
  const hasInventory = hasPurchase && progress.hasInventory
  const hasProduct = (data.products ?? []).length > 0
  const steps = [
    ...(data.businessProfile?.tracksVariants ? [{ icon: Shapes, title: 'Crea tu primer producto', description: 'Ponle nombre, precio y sus variantes, como tallas o colores. Después compras y vendes cada variante por separado.', to: '/productos', action: hasProduct ? 'Ver mis productos' : 'Crear mi primer producto', complete: hasProduct }] : []),
    { icon: PackagePlus, title: `Registra una ${terms.purchaseSingularLower}`, description: `Cuánto invertiste, transporte, otros gastos y qué recibiste. Al guardarla se calcula el costo y se suma al inventario.`, to: '/pacas/nueva', action: hasPurchase ? `Registrar otra ${terms.purchaseSingularLower}` : `Registrar mi primera ${terms.purchaseSingularLower}`, complete: hasPurchase },
    { icon: ScanLine, title: 'Revisa inventario y precios', description: 'Qué tienes disponible por categoría y su precio sugerido. Se actualiza con cada compra, venta o daño.', to: '/inventario', action: 'Ver mi inventario', complete: hasInventory },
    { icon: UsersRound, title: 'Agrega a tus clientes', description: 'Guarda sus datos una vez para ver su historial y lo que te deben. Útil si vendes por encargo, apartado o con abonos.', to: '/clientes/nuevo', action: hasCustomer ? 'Agregar otro cliente' : 'Crear mi primer cliente', complete: hasCustomer },
    { icon: ClipboardList, title: 'Registra una venta', description: 'Elige qué vendiste, el cliente y cómo pagó: todo, un abono o pendiente. Descuenta existencias y actualiza tus cobros.', to: '/ventas/nueva', action: hasSale ? 'Registrar otra venta' : 'Registrar mi primera venta', complete: hasSale },
  ]
  const completedSteps = steps.filter((step) => step.complete).length
  const nextIndex = steps.findIndex((step) => !step.complete)

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Primeros pasos" backTo="/mas" />
      <div className="page-content grid items-start gap-4 pb-5 pt-3 md:pb-8 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:gap-6">
        <div className="space-y-4">
          <section className="rounded-3xl bg-cs-panel p-5 text-white sm:p-6">
            <p className="text-xs font-bold uppercase tracking-[0.06em] text-cs-on-panel-muted">Tu avance</p>
            <p className="mt-1 text-2xl font-extrabold">{completedSteps} de {steps.length} pasos listos</p>
            <div className="mt-3 flex gap-1.5" aria-hidden="true">{steps.map((step, index) => <span key={index} className={`h-1.5 flex-1 rounded-full ${step.complete ? 'bg-[#5fd0c9]' : 'bg-white/15'}`} />)}</div>
            <p className="mt-3 text-[13px] leading-5 text-cs-on-panel-muted">No tienes que hacerlo todo hoy. Sigue el orden del día a día: compras, inventario, clientes y ventas.</p>
            <Link to="/recorrido-inicial" className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-2xl bg-white/10 px-4 text-sm font-bold text-white ring-1 ring-white/15 hover:bg-white/15">Ver la presentación otra vez<ArrowRight aria-hidden="true" size={16} /></Link>
          </section>
          <ol aria-label="Recorrido principal" className="space-y-3">
            {steps.map((step, index) => <GuideStep key={step.to} number={index + 1} {...step} isNext={index === nextIndex} />)}
          </ol>
        </div>

        <div className="space-y-4">
          <section className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
            <h2 className="text-[17px] font-bold">Cobros y entregas</h2>
            <p className="mt-1 text-[13px] leading-5 text-cs-muted">En Pedidos registras abonos, completas pagos y marcas cuándo una entrega está lista o se entregó.</p>
            <Link to={hasFollowUp ? '/ventas?estado=cobrar' : '/ventas'} className="summary-card mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-xl text-sm font-bold text-cs-accent">{hasFollowUp ? 'Revisar pendientes' : 'Ver pedidos'}<ArrowRight aria-hidden="true" size={16} /></Link>
          </section>
          <section aria-labelledby="control-tools-title">
            <h2 id="control-tools-title" className="mb-2 px-1 text-xs font-bold uppercase tracking-[0.06em] text-cs-muted">Cuando ya estás en marcha</h2>
            <ul className="divide-y divide-cs-line overflow-hidden rounded-3xl bg-cs-surface shadow-cs-card">
              {tools(terms).map(({ to, icon: Icon, title, description }) => (
                <li key={to}>
                  <Link to={to} className="summary-card flex min-h-[4.25rem] items-center gap-3 px-4 py-3 hover:bg-[#fbfcfd]">
                    <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-cs-accent-soft text-cs-on-accent-soft"><Icon aria-hidden="true" size={19} /></span>
                    <span className="min-w-0"><span className="block text-[15px] font-bold leading-6">{title}</span><span className="block text-[13px] leading-5 text-cs-muted">{description}</span></span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
          <p className="px-1 text-[13px] leading-5 text-cs-muted">Esta guía siempre está en Más → Primeros pasos. No bloquea tu trabajo.</p>
        </div>
      </div>
    </div>
  )
}
