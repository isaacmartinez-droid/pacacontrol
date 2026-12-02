import { Crown } from 'lucide-react'
import { Field } from '../sales/SaleFormParts'

// Campos comunes de nuevo cliente y editar cliente.
export default function CustomerFormFields({ form, onChange }) {
  return (
    <div className="space-y-4">
      <Field label="Nombre">
        <input className="auth-input" type="text" maxLength="120" autoComplete="name" placeholder="Ej. María López" required value={form.name} onChange={(event) => onChange('name', event.target.value)} />
      </Field>
      <Field label="Teléfono (opcional)">
        <input className="auth-input" type="tel" maxLength="30" inputMode="tel" autoComplete="tel" placeholder="Ej. 8888 8888" value={form.phone} onChange={(event) => onChange('phone', event.target.value)} />
      </Field>
      <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl bg-cs-sunken p-4">
        <Crown aria-hidden="true" className="shrink-0 text-amber-600" size={20} />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold">Cliente prioritario</span>
          <span className="block text-[13px] leading-5 text-cs-muted">Para reconocer a quienes compran seguido.</span>
        </span>
        <input type="checkbox" className="peer sr-only" checked={form.isPriority} onChange={(event) => onChange('isPriority', event.target.checked)} />
        <span aria-hidden="true" className="relative h-7 w-12 shrink-0 rounded-full bg-cs-line-strong transition peer-checked:bg-cs-accent peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-cs-focus after:absolute after:left-1 after:top-1 after:size-5 after:rounded-full after:bg-white after:transition peer-checked:after:translate-x-5" />
      </label>
    </div>
  )
}
