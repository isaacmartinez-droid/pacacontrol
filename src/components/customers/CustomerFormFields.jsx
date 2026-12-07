import { Crown } from 'lucide-react'
import { Field, SwitchTrack } from '../sales/SaleFormParts'

// Campos comunes de nuevo cliente y editar cliente.
export default function CustomerFormFields({ form, onChange, fieldProps = (name) => ({ name }) }) {
  return (
    <div className="space-y-4">
      <Field label="Nombre">
        <input {...fieldProps('name')} className="auth-input" type="text" maxLength="120" autoComplete="name" placeholder="Ej. María López" required value={form.name} onChange={(event) => onChange('name', event.target.value)} />
      </Field>
      <Field label="Teléfono (opcional)">
        <input {...fieldProps('phone')} className="auth-input" type="tel" maxLength="30" inputMode="tel" autoComplete="tel" placeholder="Ej. 8888 8888" value={form.phone} onChange={(event) => onChange('phone', event.target.value)} />
      </Field>
      <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl bg-cs-sunken p-4">
        <Crown aria-hidden="true" className="shrink-0 text-amber-600" size={20} />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold">Cliente prioritario</span>
          <span className="block text-[13px] leading-5 text-cs-muted">Para reconocer a quienes compran seguido.</span>
        </span>
        <input type="checkbox" className="peer sr-only" checked={form.isPriority} onChange={(event) => onChange('isPriority', event.target.checked)} />
        <SwitchTrack />
      </label>
    </div>
  )
}
