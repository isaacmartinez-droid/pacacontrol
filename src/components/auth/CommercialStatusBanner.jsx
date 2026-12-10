import { CircleAlert, CreditCard, MessageCircle } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { MONTHLY_PRICE_LABEL, whatsappUrl } from '../../utils/support'

const messages = {
  trial_7_days: `Tu prueba termina en 7 días. Para seguir usando ControlShop el plan cuesta ${MONTHLY_PRICE_LABEL}.`,
  trial_3_days: `Tu prueba termina en 3 días. Para seguir, el plan cuesta ${MONTHLY_PRICE_LABEL}.`,
  trial_1_day: 'Tu prueba termina mañana. Paga para continuar sin interrupciones.',
  trial_expired: 'Tu prueba terminó y tu cuenta está en periodo de gracia.',
  payment_7_days: 'Tu mensualidad vence en 7 días.',
  payment_3_days: 'Tu mensualidad vence en 3 días.',
  payment_1_day: 'Tu mensualidad vence mañana.',
  payment_expired: 'Tu mensualidad venció y tu cuenta está en periodo de gracia.',
  grace_started: 'Tu cuenta está en periodo de gracia. Paga antes de la fecha límite para evitar una suspensión.',
}

const whatsappText = {
  trial: 'Hola, mi prueba de ControlShop está por terminar y quiero continuar. ¿Cómo hago el pago?',
  payment: 'Hola, quiero pagar mi mensualidad de ControlShop. ¿Cómo hago el pago?',
}

function CommercialStatusBanner() {
  const { commercialNotices } = useAuth()
  const { pathname } = useLocation()
  const notice = commercialNotices.find((item) => messages[item.notice_type])
  if (!notice || pathname === '/pagar') return null
  const text = notice.notice_type.startsWith('trial') ? whatsappText.trial : whatsappText.payment

  return (
    <aside role="status" className="border-b border-amber-200 bg-amber-50 px-4 py-3 text-amber-950 sm:px-6 lg:px-8">
      <div className="mx-auto flex w-full max-w-[96rem] flex-col gap-2 text-sm font-semibold leading-6 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <p className="flex items-start gap-3">
          <CircleAlert className="mt-0.5 shrink-0" size={19} />
          <span>{messages[notice.notice_type]} {notice.notice_type === 'grace_started' && notice.due_at ? `Fecha límite: ${new Intl.DateTimeFormat('es-NI', { dateStyle: 'long', timeZone: 'America/Managua' }).format(new Date(notice.due_at))}.` : ''}</span>
        </p>
        <div className="flex shrink-0 gap-2">
          <Link to="/pagar" className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-amber-900 px-4 text-sm font-extrabold text-white hover:bg-amber-950">
            <CreditCard aria-hidden="true" size={18} />Pagar
          </Link>
          <a href={whatsappUrl(text)} target="_blank" rel="noreferrer" aria-label="Escribir por WhatsApp" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm font-extrabold text-amber-950 ring-1 ring-amber-300 hover:bg-amber-100">
            <MessageCircle aria-hidden="true" size={18} /><span className="hidden sm:inline">WhatsApp</span>
          </a>
        </div>
      </div>
    </aside>
  )
}

export default CommercialStatusBanner
