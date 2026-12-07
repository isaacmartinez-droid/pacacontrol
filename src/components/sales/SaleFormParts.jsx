import { Minus, Plus } from 'lucide-react'

// Piezas comunes de los formularios de venta (nueva venta y editar pedido).

export function Card({ title, action, children }) {
  return (
    <section className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-[17px] font-bold">{title}</h2>{action}</div>
      {children}
    </section>
  )
}

export function Segmented({ label, options, value, onChange }) {
  return (
    <div role="group" aria-label={label} className={`grid gap-1 rounded-2xl bg-cs-sunken p-1 ${options.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
      {options.map((option) => {
        const Icon = option.icon
        const selected = option.id === value
        return (
          <button key={option.id} type="button" aria-pressed={selected} onClick={() => onChange(option.id)} className={`summary-card flex min-h-12 items-center justify-center gap-1.5 rounded-xl px-2 text-center text-[13px] font-bold leading-4 sm:text-sm ${selected ? 'bg-cs-surface text-cs-ink shadow-[0_1px_2px_rgba(11,27,58,0.12)]' : 'text-cs-muted'}`}>
            {Icon && <Icon aria-hidden="true" size={17} />}{option.label}
          </button>
        )
      })}
    </div>
  )
}

// Elección entre modos (lote o producto) como tarjetas con círculo de radio,
// para que se lea como "elige uno" y no como pestañas.
export function ModeChoice({ label, title, options, value, onChange, compact = false }) {
  return (
    <fieldset className="min-w-0">
      <legend className={title ? 'mb-2 px-1 text-[15px] font-extrabold text-cs-ink' : 'sr-only'}>{title || label}</legend>
      <div role="radiogroup" aria-label={label} className="grid gap-2 sm:grid-cols-2">
        {options.map((option) => {
          const Icon = option.icon
          const selected = option.id === value
          return (
            <button key={option.id} type="button" role="radio" aria-checked={selected} onClick={() => onChange(option.id)}
              className={`flex min-h-12 w-full items-start gap-3 rounded-2xl border-2 bg-cs-surface text-left text-cs-ink transition-colors ${compact ? 'px-3 py-2.5' : 'px-4 py-3'} ${selected ? 'border-cs-accent bg-cs-accent-soft' : 'border-cs-line-strong/60 hover:border-cs-accent'}`}>
              <span aria-hidden="true" className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border-2 ${selected ? 'border-cs-accent' : 'border-cs-muted/60'}`}>
                {selected && <span className="size-2.5 rounded-full bg-cs-accent" />}
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-[15px] font-extrabold leading-5">{Icon && <Icon aria-hidden="true" size={17} className={selected ? 'text-cs-accent' : 'text-cs-ink'} />}{option.label}</span>
                {option.hint && <span className="mt-0.5 block text-[13px] font-medium leading-5 text-cs-ink/75">{option.hint}</span>}
              </span>
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}

// `error` muestra el mensaje junto al campo que lo causó (ver useFieldError).
export function Field({ label, error, children }) {
  return <label className="block text-[13px] font-semibold text-cs-muted"><span className="mb-1.5 block">{label}</span>{children}{error && <span className="mt-1.5 block text-[13px] font-semibold text-cs-danger">{error}</span>}</label>
}

// Tope por campo: muy por encima de cualquier monto de un negocio pequeño y
// lejos del límite de la base (numeric(12,2)), para que las sumas no desborden.
export const MAX_MONEY_AMOUNT = 99999999.99

export function MoneyField({ label, min = 0, max = MAX_MONEY_AMOUNT, value, onChange, required = false, error, inputProps, ariaLabel }) {
  const tooLarge = Number(value) > max
  return (
    <Field label={label} error={error}>
      <div className="relative">
        <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-4 text-[15px] font-bold text-cs-muted">C$</span>
        <input aria-label={ariaLabel} {...inputProps} type="number" min={min} max={max} step="0.01" inputMode="decimal" enterKeyHint="done" required={required} value={value} aria-invalid={tooLarge || inputProps?.['aria-invalid'] || undefined} onChange={(event) => onChange(event.target.value)} className="auth-input auth-input--money text-[17px] font-extrabold" />
      </div>
      {tooLarge && <span role="alert" className="mt-1.5 block text-[13px] font-semibold text-cs-danger">El monto máximo es C$99,999,999.99.</span>}
    </Field>
  )
}

// La etiqueta apunta al campo por id: los botones − y + quedan fuera de ella.
export function QuantityStepper({ id, name, label, value, onChange }) {
  const step = (delta) => onChange(Math.max(1, (Number(value) || 0) + delta))
  return (
    <div>
      <label htmlFor={id} className="block text-[13px] font-semibold text-cs-muted">{label}</label>
      <div className="mt-1.5 flex h-[3.25rem] items-center rounded-2xl bg-cs-surface ring-1 ring-cs-line-strong focus-within:ring-2 focus-within:ring-cs-focus">
        <button type="button" onClick={() => step(-1)} aria-label={`Restar uno a ${label.toLowerCase()}`} className="summary-card grid h-full w-10 shrink-0 place-items-center rounded-l-2xl text-cs-ink"><Minus aria-hidden="true" size={16} /></button>
        <input id={id} name={name} type="number" min="1" step="1" inputMode="numeric" enterKeyHint="done" value={value} onChange={(event) => onChange(event.target.value)} className="w-full min-w-0 bg-transparent text-center text-[17px] font-extrabold text-cs-ink outline-none" />
        <button type="button" onClick={() => step(1)} aria-label={`Sumar uno a ${label.toLowerCase()}`} className="summary-card grid h-full w-10 shrink-0 place-items-center rounded-r-2xl text-cs-ink"><Plus aria-hidden="true" size={16} /></button>
      </div>
    </div>
  )
}

export function SummaryRow({ label, value, strong = false, danger = false, small = false }) {
  return <div className="flex justify-between gap-4"><dt className={small ? '' : 'text-cs-muted'}>{label}</dt><dd className={`text-right font-bold tabular-nums ${strong ? 'text-amber-800' : ''} ${danger ? 'text-cs-danger' : ''}`}>{value}</dd></div>
}

// Barra fija del teléfono con el total y el botón principal; en computadora queda dentro del resumen.
export function StickySubmit({ totalLabel = 'Total', total, children }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-cs-line bg-cs-surface/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur lg:static lg:mt-4 lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
      <div className="mx-auto flex max-w-2xl items-center gap-3">
        <div className="min-w-0 lg:hidden"><p className="text-xs font-semibold text-cs-muted">{totalLabel}</p><p className="text-lg font-extrabold tabular-nums">{total}</p></div>
        {children}
      </div>
    </div>
  )
}

// Dibujo del interruptor. Va justo después de un <input type="checkbox" className="peer sr-only">
// dentro del mismo <label>: el input sigue siendo el control real (teclado y lector de pantalla).
export function SwitchTrack() {
  return <span aria-hidden="true" className="relative h-7 w-12 shrink-0 rounded-full bg-cs-line-strong transition peer-checked:bg-cs-accent peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-cs-focus after:absolute after:left-1 after:top-1 after:size-5 after:rounded-full after:bg-white after:transition peer-checked:after:translate-x-5" />
}
