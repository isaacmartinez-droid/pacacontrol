import { formatCurrency } from '../../utils/currency'

// Medidas del dibujo (viewBox); el SVG escala con su contenedor hasta 28rem.
const WIDTH = 326
const BASE = 126
const TOP = 26
const PLOT_LEFT = 40
const SLOT = (WIDTH - PLOT_LEFT) / 7

function compactMoney(value) {
  if (value >= 1000000) return `C$${Math.round(value / 100000) / 10} M`.replace('.0 M', ' M')
  if (value >= 1000) return `C$${Math.round(value / 100) / 10}k`.replace('.0k', 'k')
  return `C$${Math.round(value)}`
}

// Paso "redondo" del eje (1, 2, 2.5 o 5 × 10ⁿ) para tener 2 o 3 líneas guía.
function niceStep(max) {
  const raw = max / 3
  const power = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((step) => step >= raw)
}

// Barras de ventas registradas por día de esta semana; detrás, la semana
// anterior más tenue. Todo sale de las ventas reales del negocio.
function WeekSalesChart({ week }) {
  const { days, weekTotal, change, previousToDate } = week
  const dataMax = Math.max(...days.map((day) => Math.max(day.total, day.previousTotal)), 0)
  const step = dataMax > 0 ? niceStep(dataMax) : 0
  const axisMax = step > 0 ? Math.ceil(dataMax / step) * step : 0
  const y = (value) => BASE - (axisMax > 0 ? (value / axisMax) * (BASE - TOP) : 0)
  const ticks = step > 0 ? Array.from({ length: Math.round(axisMax / step) }, (_, index) => (index + 1) * step) : []
  const description = days.filter((day) => !day.isFuture).map((day) => `${day.isToday ? 'hoy' : day.label}: ${formatCurrency(day.total)}`).join(', ')

  return (
    <section aria-labelledby="week-sales-title" className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="week-sales-title" className="text-[17px] font-bold leading-6">Ventas de la semana</h2>
        {change !== null ? (
          <span className={`text-[13px] font-bold ${change >= 0 ? 'text-cs-success' : 'text-cs-danger'}`}>
            {change >= 0 ? '▲' : '▼'} {Math.abs(Math.round(change * 100))}% vs. semana anterior
          </span>
        ) : previousToDate > 0 && (
          <span className="text-[13px] font-semibold text-cs-muted">vs. semana anterior: {formatCurrency(previousToDate)}</span>
        )}
      </div>
      <p className="mt-0.5 text-[13px] font-semibold text-cs-muted">{formatCurrency(weekTotal)} desde el lunes</p>

      {dataMax === 0 ? (
        <p className="mt-4 rounded-2xl bg-cs-sunken p-4 text-center text-sm font-semibold text-cs-muted">Todavía no hay ventas esta semana ni la anterior.</p>
      ) : (
        <svg viewBox={`0 0 ${WIDTH} ${BASE + 24}`} className="mx-auto mt-3 block h-auto w-full max-w-[28rem]" role="img" aria-label={`Ventas por día de esta semana: ${description}`}>
          <line x1="0" x2={WIDTH} y1={BASE} y2={BASE} stroke="var(--color-cs-line)" strokeWidth="1" />
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1="0" x2={WIDTH} y1={y(tick)} y2={y(tick)} stroke="var(--color-cs-line)" strokeWidth="1" />
              <text x="0" y={y(tick) - 4} fontSize="10" fontWeight="500" fill="var(--color-cs-muted)">{compactMoney(tick)}</text>
            </g>
          ))}
          {days.map((day, index) => {
            const x = PLOT_LEFT + index * SLOT + 4
            const previousTop = y(day.previousTotal)
            const currentTop = y(day.total)
            return (
              <g key={day.key}>
                {day.previousTotal > 0 && <rect x={x} y={previousTop} width="12" height={BASE - previousTop} rx="3" fill="var(--color-cs-focus)" fillOpacity="0.3" />}
                {day.total > 0 && <rect x={x + 4} y={currentTop} width="20" height={BASE - currentTop} rx="5" fill="var(--color-cs-accent)" />}
                {day.isToday && day.total > 0 && (
                  // En los últimos días (sábado y domingo) la cifra se alinea al borde
                  // derecho de la barra para no salirse del gráfico; en los primeros, al izquierdo.
                  <text x={index >= 5 ? x + 24 : index <= 1 ? x + 4 : x + 14} y={Math.max(12, currentTop - 7)} textAnchor={index >= 5 ? 'end' : index <= 1 ? 'start' : 'middle'} fontSize="12" fontWeight="800" fill="var(--color-cs-ink)">{formatCurrency(day.total)}</text>
                )}
                <text x={x + 14} y={BASE + 18} textAnchor="middle" fontSize="12" fontWeight={day.isToday ? 800 : 600} fill={day.isToday ? 'var(--color-cs-ink)' : 'var(--color-cs-muted)'}>{day.isToday ? 'Hoy' : day.label}</text>
              </g>
            )
          })}
        </svg>
      )}
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] font-medium text-cs-muted">
        <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-[3px] bg-cs-accent" />Esta semana</span>
        <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-[3px] bg-cs-focus/30" />Semana pasada</span>
      </div>
    </section>
  )
}

export default WeekSalesChart
