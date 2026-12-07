import { useEffect, useState } from 'react'
import { CircleAlert, LoaderCircle, Save } from 'lucide-react'
import { useNavigate, useParams } from 'react-router-dom'
import EmptyState from '../components/common/EmptyState'
import LoadNotice from '../components/common/LoadNotice'
import PageHeader from '../components/common/PageHeader'
import CustomerFormFields from '../components/customers/CustomerFormFields'
import { Card, StickySubmit } from '../components/sales/SaleFormParts'
import { useCustomer, useSaveCustomer } from '../hooks/useCustomers'
import { useFieldError } from '../hooks/useFieldError'
import { friendlyErrorMessage } from '../utils/errorMessages'

export default function EditCustomerPage() {
  const { customerId } = useParams()
  const navigate = useNavigate()
  const { customer, isLoading, error, refetch } = useCustomer(customerId)
  const { updateCustomer } = useSaveCustomer()
  const [form, setForm] = useState(null)
  const [isSaving, setIsSaving] = useState(false)
  const formError = useFieldError({ paused: isSaving })

  useEffect(() => {
    if (customer && !form) setForm({ name: customer.name, phone: customer.phone, isPriority: customer.priority })
  }, [customer, form])

  function update(field, value) { setForm((current) => ({ ...current, [field]: value })); formError.clear() }
  async function submit(event) {
    event.preventDefault()
    if (!form.name.trim()) return formError.fail('Escribe el nombre del cliente.', 'name')
    setIsSaving(true)
    try {
      await updateCustomer(customerId, form)
      navigate(`/clientes/${encodeURIComponent(customerId)}`, { replace: true })
    } catch (saveError) { formError.fail(friendlyErrorMessage(saveError, 'No fue posible editar el cliente.'), saveError.field) }
    finally { setIsSaving(false) }
  }

  if (error && !form) return <div className="min-h-full bg-cs-canvas"><PageHeader title="Editar cliente" backTo="/clientes" /><div className="page-content py-4"><LoadNotice error={error} onRetry={refetch} /></div></div>
  if (!customer && !isLoading) return <div className="min-h-full bg-cs-canvas"><PageHeader title="Cliente no encontrado" backTo="/clientes" /><div className="page-content py-4"><EmptyState icon={CircleAlert} title="Este cliente no está disponible" description="Puede haberse eliminado o no pertenecer a esta cuenta." /></div></div>
  if (!form) return <div className="min-h-full bg-cs-canvas"><PageHeader title="Cargando cliente…" backTo="/clientes" /></div>

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Editar cliente" backTo={`/clientes/${encodeURIComponent(customerId)}`} />
      <div className="page-content pb-[calc(6.5rem+env(safe-area-inset-bottom))] pt-3 lg:pb-8">
        <form onSubmit={submit} className="mx-auto max-w-xl space-y-4">
          <Card title="Datos del cliente">
            <CustomerFormFields form={form} onChange={update} fieldProps={formError.fieldProps} />
            <p className="mt-4 text-[13px] leading-5 text-cs-muted">Sus compras, pagos y deudas se conservan.</p>
          </Card>
          {formError.message && <p role="alert" className="rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger">{formError.message}</p>}
          <StickySubmit totalLabel="Cliente" total={form.name.trim() ? <span className="line-clamp-2 max-w-[11rem] break-words text-[15px] leading-5">{form.name.trim()}</span> : '—'}>
            <button type="submit" disabled={isSaving} className="auth-primary ml-auto inline-flex min-h-[3.25rem] flex-1 items-center whitespace-nowrap justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-60 lg:w-full">
              {isSaving ? <LoaderCircle aria-hidden="true" className="animate-spin" size={18} /> : <Save aria-hidden="true" size={18} />}{isSaving ? 'Guardando…' : 'Guardar cambios'}
            </button>
          </StickySubmit>
        </form>
      </div>
    </div>
  )
}
