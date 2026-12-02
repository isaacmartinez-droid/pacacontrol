import { Link } from 'react-router-dom'

function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="rounded-3xl bg-cs-surface px-6 py-10 text-center shadow-cs-card">
      <div className="mx-auto grid size-14 place-items-center rounded-2xl bg-cs-accent-soft text-cs-on-accent-soft">
        <Icon aria-hidden="true" size={26} />
      </div>
      <h2 className="mt-4 text-[17px] font-bold text-cs-ink">{title}</h2>
      <p className="mx-auto mt-2 max-w-xs text-[15px] leading-6 text-cs-muted">{description}</p>
      {action && (
        <Link to={action.to} className="auth-primary mt-5 inline-flex min-h-12 items-center justify-center rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover">
          {action.label}
        </Link>
      )}
    </div>
  )
}

export default EmptyState
