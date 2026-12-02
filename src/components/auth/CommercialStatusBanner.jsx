import { CircleAlert } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'

const messages = {
  trial_7_days: 'Tu prueba termina pronto. Revisa con soporte cómo continuar usando ControlShop.',
  trial_3_days: 'Tu prueba termina en pocos días. Contacta a soporte si deseas continuar.',
  trial_1_day: 'Tu prueba termina mañana. Contacta a soporte para evitar interrupciones.',
  trial_expired: 'Tu prueba terminó y tu cuenta está en periodo de gracia.',
  payment_7_days: 'Tu mensualidad vence pronto. Coordina el pago con soporte.',
  payment_3_days: 'Tu mensualidad vence en pocos días. Coordina el pago con soporte.',
  payment_1_day: 'Tu mensualidad vence mañana. Coordina el pago con soporte.',
  payment_expired: 'Tu mensualidad venció y tu cuenta está en periodo de gracia.',
  grace_started: 'Tu cuenta está en periodo de gracia. Contacta a soporte antes de la fecha indicada para evitar una suspensión.',
}

function CommercialStatusBanner() {
  const { commercialNotices } = useAuth()
  const notice = commercialNotices.find((item) => messages[item.notice_type])
  if (!notice) return null

  return (
    <aside role="status" className="border-b border-amber-200 bg-amber-50 px-4 py-3 text-amber-950 sm:px-6 lg:px-8">
      <div className="mx-auto flex w-full max-w-[96rem] items-start gap-3 text-sm font-semibold leading-6">
        <CircleAlert className="mt-0.5 shrink-0" size={19} />
        <p>{messages[notice.notice_type]} {notice.notice_type === 'grace_started' && notice.due_at ? `Fecha límite: ${new Intl.DateTimeFormat('es-NI', { dateStyle: 'long', timeZone: 'America/Managua' }).format(new Date(notice.due_at))}.` : ''}</p>
      </div>
    </aside>
  )
}

export default CommercialStatusBanner
