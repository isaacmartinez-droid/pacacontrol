import PageHeader from '../components/common/PageHeader'
import PaymentPanel from '../components/billing/PaymentPanel'
import { useAuth } from '../context/AuthContext'

export default function PaymentPage() {
  const { isDemo } = useAuth()
  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Pagar mensualidad" backTo="/mas" />
      <div className="page-content mx-auto max-w-xl pb-8 pt-3">
        {isDemo
          ? <p className="rounded-3xl bg-cs-surface p-5 text-[15px] font-semibold leading-6 shadow-cs-card">En la demo no se cobra. En tu cuenta real aquí verás el monto, los datos para transferir y el botón para avisar tu pago.</p>
          : <PaymentPanel />}
      </div>
    </div>
  )
}
