import { useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  ClipboardList,
  PackagePlus,
  Sparkles,
  UsersRound,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { BrandWordmark } from '../components/common/BrandLogo'
import { usePacaData } from '../context/PacaDataContext'
import { getBusinessTerms } from '../utils/businessProfile'

const tourSteps = (terms) => [
  {
    icon: Sparkles,
    eyebrow: 'Bienvenida',
    title: 'Conoce cómo funciona ControlShop',
    description: 'Tu espacio está listo. En menos de un minuto te mostramos el orden más útil para administrar tu negocio todos los días.',
    detail: 'No tienes que memorizarlo: al terminar tendrás una guía disponible cuando la necesites.',
    preview: ['Compras e inventario', 'Clientes y pedidos', 'Cobros y resultados'],
  },
  {
    icon: BarChart3,
    eyebrow: '1. Inicio',
    title: 'Aquí entiendes cómo va tu negocio',
    description: `Ves cuánto vendiste hoy, qué necesita tu atención, dónde está tu dinero y cómo va la ${terms.purchaseSingularLower} que estás vendiendo.`,
    detail: 'Empieza el día aquí para saber qué necesita atención sin revisar pantalla por pantalla.',
    preview: ['Vendiste hoy', 'Requiere tu atención', 'Tu dinero'],
  },
  {
    icon: PackagePlus,
    eyebrow: '2. Compras',
    title: `Registra cada ${terms.purchaseSingularLower} desde que llega`,
    description: `Anota inversión, transporte, otros gastos, categorías y cantidades recibidas. Así el inventario y el costo nacen con datos reales.`,
    detail: `Cada ${terms.purchaseSingularLower} conserva su historial y puedes consultarla sin perder información.`,
    preview: ['Inversión real', 'Existencias por categoría', 'Precios sugeridos'],
  },
  {
    icon: UsersRound,
    eyebrow: '3. Clientes',
    title: 'Guarda a quienes te compran',
    description: 'Registras a una persona una sola vez y luego encuentras sus pedidos, pagos y saldo pendiente cuando necesitas cobrarle.',
    detail: 'Si una venta queda a crédito, el cliente permite conservar ese saldo correctamente.',
    preview: ['Historial de compras', 'Saldo pendiente', 'Datos de contacto'],
  },
  {
    icon: ClipboardList,
    eyebrow: '4. Pedidos',
    title: 'Cada venta descuenta y ordena',
    description: `Elige qué vendiste, registra si el pago fue completo, parcial o pendiente, y define si se recoge o se entrega.`,
    detail: 'Después puedes registrar abonos, completar pagos y actualizar la entrega sin perder el historial.',
    preview: ['Venta y abonos', 'Entrega o retiro', 'Inventario actualizado'],
  },
  {
    icon: CheckCircle2,
    eyebrow: 'Listo para comenzar',
    title: 'Controla lo importante sin complicarte',
    description: 'Cuando ya tengas movimiento, usa Más para gastos, arqueo de caja, alertas, reportes y ajustes. Todo parte de las operaciones que registras aquí.',
    detail: 'Puedes volver a esta explicación o consultar la guía de primeros pasos en cualquier momento.',
    preview: ['Gastos y caja', 'Alertas', 'Reportes'],
  },
]

export default function ProductIntroductionPage() {
  const navigate = useNavigate()
  const { data } = usePacaData()
  const terms = getBusinessTerms(data.businessProfile)
  const steps = tourSteps(terms)
  const [currentStep, setCurrentStep] = useState(0)
  const step = steps[currentStep]
  const Icon = step.icon
  const isLastStep = currentStep === steps.length - 1

  function skipTour() {
    navigate('/', { replace: true })
  }

  function nextStep() {
    if (isLastStep) {
      navigate('/primeros-pasos', { replace: true })
      return
    }
    setCurrentStep((current) => current + 1)
  }

  return (
    <main className="auth-backdrop auth-backdrop-always relative grid min-h-dvh overflow-hidden px-5 py-5 text-white sm:px-8 sm:py-8">
      <section className="relative mx-auto flex w-full max-w-5xl flex-col">
        <header className="flex items-center justify-between gap-4">
          <BrandWordmark surface="dark" className="h-8 w-auto sm:h-9" />
          <button type="button" onClick={skipTour} className="min-h-11 rounded-2xl px-3 text-sm font-bold text-cs-on-panel-muted transition hover:bg-white/10 hover:text-white">
            Saltar recorrido
          </button>
        </header>

        <div className="my-auto grid flex-1 items-center gap-8 py-8 lg:grid-cols-[minmax(0,1.05fr)_minmax(20rem,0.95fr)] lg:gap-14">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.08em] text-[#5fd0c9]">{step.eyebrow}</p>
            <h1 className="mt-4 max-w-xl text-3xl font-extrabold tracking-tight text-white sm:text-5xl">{step.title}</h1>
            <p className="mt-5 max-w-xl text-base leading-7 text-white/90 sm:text-lg">{step.description}</p>
            <p className="mt-4 max-w-xl text-sm leading-6 text-cs-on-panel-muted">{step.detail}</p>
          </div>

          <div className="rounded-[2rem] bg-cs-surface p-5 text-cs-ink shadow-2xl shadow-black/25 sm:p-7">
            <span className="grid size-16 place-items-center rounded-3xl bg-cs-accent-soft text-cs-on-accent-soft"><Icon aria-hidden="true" size={31} /></span>
            <p className="mt-6 text-xs font-bold uppercase tracking-[0.06em] text-cs-muted">Así te ayuda</p>
            <ul className="mt-4 space-y-3">
              {step.preview.map((item) => (
                <li key={item} className="flex items-center gap-3 rounded-2xl bg-cs-sunken px-4 py-3 text-[15px] font-semibold">
                  <CheckCircle2 aria-hidden="true" className="shrink-0 text-cs-success" size={18} />{item}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <footer className="flex flex-col gap-4 border-t border-white/10 pt-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex gap-2" aria-label={`Paso ${currentStep + 1} de ${steps.length}`}>
            {steps.map((item, index) => <span key={item.title} className={`h-2 w-7 rounded-full transition ${index === currentStep ? 'bg-white' : index < currentStep ? 'bg-[#5fd0c9]' : 'bg-white/20'}`} />)}
          </div>
          <div className="flex gap-3">
            {currentStep > 0 && <button type="button" onClick={() => setCurrentStep((current) => current - 1)} className="inline-flex min-h-12 items-center gap-2 rounded-2xl px-4 text-sm font-bold text-cs-on-panel-muted transition hover:bg-white/10 hover:text-white"><ArrowLeft aria-hidden="true" size={17} />Anterior</button>}
            <button type="button" onClick={nextStep} className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white transition hover:bg-cs-accent-hover active:scale-[0.98]">

              {isLastStep ? 'Ver mi guía de primeros pasos' : 'Siguiente'}<ArrowRight aria-hidden="true" size={17} />
            </button>
          </div>
        </footer>
      </section>
    </main>
  )
}
