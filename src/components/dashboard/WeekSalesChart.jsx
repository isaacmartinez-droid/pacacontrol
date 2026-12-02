import { formatCurrency } from '../../utils/currency'

const CHART_HEIGHT = 120
const BAR_TOP = 22

function compactMoney(value) {
  if (value >= 1000) return `C$${Math.round(value / 100) / 10}k`.replace('.0k', 'k')
  return formatCurrency(value)
}

// Barras de ventas registradas por día de esta semana; la semana anterior,
// detrás y más tenue. Todo sale de las ventas reales del negocio.
function WeekSalesChart({ week }) {
  const { days, weekTotal, change } = week
  const max = Math.max(...days.map((day) => Math.max(day.total, day.previousTotal)), 0)
  const scale = (value) => (max > 0 ? (value / max) * (CHART_HEIGHT - BAR_TOP) : 0)
  const today = days.find((day) => day.isToday)
  const description = days.filter((day) => !day.isFuture).map((day) => `${day.label}: ${formatCurrency(day.total)}`).join(', ')

  return (
    <section aria-labelledby="week-sales-title" className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="week-sales-title" className="text-[17px] font-bold leading-6">Ventas de la semana</h2>
        {change !== null && (
          <span className={`text-[13px] font-bold ${change >= 0 ? 'text-cs-success' : 'text-cs-danger'}`}>
            {change >= 0 ? '▲' : '▼'} {Math.abs(Math.round(change * 100))}% vs. semana pasada
          </span>
        )}
      </div>
      <p className="mt-0.5 text-[13px] font-semibold text-cs-muted">{formatCurrency(weekTotal)} registrados desde el lunes</p>

      {max === 0 ? (
        <p className="mt-4 rounded-2xl bg-cs-sunken p-4 text-center text-sm font-semibold text-cs-muted">Todavía no hay ventas esta semana.</p>
      ) : (
        <svg viewBox={`0 0 280 ${CHART_HEIGHT + 22}`} className="mx-auto mt-3 block h-auto w-full max-w-[26rem]" role="img" aria-label={`Ventas por día: ${description}`}>
          <line x1="0" x2="280" y1={CHART_HEIGHT} y2={CHART_HEIGHT} stroke="var(--color-cs-line)" strokeWidth="1" />
          {days.map((day, index) => {
            const x = index * 40 + 8
            const previous = scale(day.previousTotal)
            const current = scale(day.total)
            return (
              <g key={day.key}>
                {previous > 0 && <rect x={x} y={CHART_HEIGHT - previous} width="14" height={previous} rx="3" fill="var(--color-cs-focus)" fillOpacity="0.22" />}
                {current > 0 && <rect x={x + 6} y={CHART_HEIGHT - current} width="20" height={current} rx="5" fill="var(--color-cs-accent)" />}
                {day.isToday && day.total > 0 && (
                  <text x={x + 16} y={CHART_HEIGHT - current - 7} textAnchor="middle" fontSize="11" fontWeight="800" fill="var(--color-cs-ink)">{compactMoney(day.total)}</text>
                )}
                <text x={x + 16} y={CHART_HEIGHT + 17} textAnchor="middle" fontSize="12" fontWeight={day.isToday ? 800 : 600} fill={day.isToday ? 'var(--color-cs-ink)' : 'var(--color-cs-muted)'}>{day.isToday ? 'Hoy' : day.label}</text>
              </g>
            )
          })}
        </svg>
      )}
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] font-medium text-cs-muted">
        <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-[3px] bg-cs-accent" />Esta semana</span>
        <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-[3px] bg-cs-focus/25" />Semana pasada</span>
        {today && <span className="sr-only">Hoy: {formatCurrency(today.total)}</span>}
      </div>
    </section>
  )
}

export default WeekSalesChart
