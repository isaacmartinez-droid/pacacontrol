import { Link } from 'react-router-dom'

const toneClasses = {
  brand: 'bg-cs-accent-soft text-cs-on-accent-soft',
  positive: 'bg-cs-success-soft text-cs-success',
  neutral: 'bg-cs-sunken text-cs-ink',
  warning: 'bg-amber-50 text-amber-800',
}

// Tarjeta de cifra secundaria del inicio (la protagonista va aparte, en azul).
function SummaryCard({ icon: Icon, label, value, detail, tone = 'brand', to, className = '' }) {
  const content = (
    <>
      <span className={`grid size-10 place-items-center rounded-2xl ${toneClasses[tone]}`}>
        <Icon aria-hidden="true" size={19} strokeWidth={2.25} />
      </span>
      <p className="mt-3 text-[13px] font-semibold leading-5 text-cs-muted">{label}</p>
      <p className="mt-0.5 truncate text-[1.625rem] font-extrabold leading-8 tracking-tight tabular-nums">{value}</p>
      <p className="mt-1 text-[13px] leading-5 text-cs-muted">{detail}</p>
    </>
  )

  const cardClassName = `summary-card flex min-w-0 flex-col rounded-3xl bg-cs-surface p-4 text-cs-ink shadow-cs-card sm:p-5 ${className} ${to ? 'transition hover:bg-[#fbfcfd] active:scale-[0.99]' : ''}`
  if (to) return <Link to={to} className={cardClassName} aria-label={`${label}: ${value}. Ver detalle`}>{content}</Link>
  return <article className={cardClassName}>{content}</article>
}

export default SummaryCard
