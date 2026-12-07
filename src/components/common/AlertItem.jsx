import { CalendarClock, ChevronRight, CircleDollarSign, PackageSearch, TriangleAlert, Truck } from 'lucide-react'
import { Link } from 'react-router-dom'

const styles = {
  stock: { icon: PackageSearch, tone: 'bg-amber-50 text-amber-800' },
  delivery: { icon: Truck, tone: 'bg-cs-accent-soft text-cs-on-accent-soft' },
  debt: { icon: CircleDollarSign, tone: 'bg-cs-danger-soft text-cs-danger' },
  damage: { icon: TriangleAlert, tone: 'bg-amber-50 text-amber-800' },
  bale: { icon: PackageSearch, tone: 'bg-amber-50 text-amber-800' },
  expiry: { icon: CalendarClock, tone: 'bg-cs-danger-soft text-cs-danger' },
}

export default function AlertItem({ notification, onOpen }) {
  const { icon: Icon, tone } = styles[notification.type] ?? styles.stock
  return (
    <Link to={notification.to} onClick={onOpen} className={`summary-card flex w-full items-start gap-3 px-4 py-4 text-left transition hover:bg-[#fbfcfd] ${notification.read ? 'bg-cs-surface' : 'bg-[#f3fbfa]'}`}>
      <span className={`grid size-10 shrink-0 place-items-center rounded-2xl ${tone}`}><Icon aria-hidden="true" size={19} /></span>
      <span className="min-w-0 flex-1">
        <span className="flex items-start justify-between gap-2">
          <span className="break-words text-[15px] font-bold leading-6 text-cs-ink">{notification.title}</span>
          {!notification.read && <span aria-label="Sin leer" className="mt-2 size-2 shrink-0 rounded-full bg-cs-danger" />}
        </span>
        <span className="mt-0.5 block text-[13px] leading-5 text-cs-muted">{notification.description}</span>
        {notification.detail && <span className="mt-0.5 block text-xs text-cs-muted">{notification.detail}</span>}
        <span className="mt-1.5 inline-flex items-center gap-0.5 text-[13px] font-bold text-cs-accent">{notification.action}<ChevronRight aria-hidden="true" size={15} /></span>
      </span>
    </Link>
  )
}
