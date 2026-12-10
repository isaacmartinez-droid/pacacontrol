import { useState } from 'react'
import { CircleAlert, CircleCheck, LoaderCircle, UserPlus } from 'lucide-react'
import { Link } from 'react-router-dom'
import PageHeader from '../components/common/PageHeader'
import CustomerFormFields from '../components/customers/CustomerFormFields'
import { Card, StickySubmit } from '../components/sales/SaleFormParts'
import { useCustomerMatches, useSaveCustomer } from '../hooks/useCustomers'
import { useFieldError } from '../hooks/useFieldError'
import { friendlyErrorMessage } from '../utils/errorMessages'

function NewCustomerPage() {
  const { createCustomer } = useSaveCustomer()
  const [form, setForm] = useState({ name: '', phone: '', isPriority: false })
  const [createdCustomer, setCreatedCustomer] = useState(null)
  const [isSaving, setIsSaving] = useState(false)
  const formError = useFieldError({ paused: isSaving })
  const { matches, isChecking } = useCustomerMatches({ name: form.name, phone: form.phone })
  // Si ya existe alguien igual, se avisa una vez; el segundo toque registra igual.
  // Cambiar el nombre o el teléfono vuelve a revisar.
  const [warned, setWarned] = useState(false)
  const showDuplicateWarning = warned && matches.length > 0

  function updateForm(field, value) {
    setForm((current) => ({ ...current, [field]: value }))
    setWarned(false)
    formError.clear()
  }

  async function handleSubmit(event) {
    event.preventDefault()
    const name = form.name.trim()

    if (!name) {
      formError.fail('Escribe el nombre del cliente.', 'name')
      return
    }

    // Con la API, esperar a que la búsqueda responda antes de decidir.
    if (isChecking) return
    if (matches.length && !warned) {
      setWarned(true)
      return
    }

    setIsSaving(true)
    formError.clear()

    try {
      const customer = await createCustomer({ ...form, name })
      setCreatedCustomer(customer)
    } catch (error) {
      formError.fail(friendlyErrorMessage(error, 'No fue posible registrar el cliente.'), error.field)
    } finally {
      setIsSaving(false)
    }
  }

  function registerAnotherCustomer() {
    setCreatedCustomer(null)
    setWarned(false)
    setForm({ name: '', phone: '', isPriority: false })
  }

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Nuevo cliente" backTo="/clientes" />
      <div className="page-content pb-[calc(6.5rem+env(safe-area-inset-bottom))] pt-3 lg:pb-8">
        {createdCustomer ? (
          <CustomerConfirmation customer={createdCustomer} onRegisterAnother={registerAnotherCustomer} />
        ) : (
          <form className="mx-auto max-w-xl space-y-4" onSubmit={handleSubmit}>
            <Card title="¿Quién es?">
              <CustomerFormFields form={form} onChange={updateForm} fieldProps={formError.fieldProps} />
            </Card>
            {showDuplicateWarning && <DuplicateWarning matches={matches} />}
            {formError.message && <p role="alert" className="rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger">{formError.message}</p>}
            <StickySubmit totalLabel="Cliente" total={form.name.trim() ? <span className="line-clamp-2 max-w-[11rem] break-words text-[15px] leading-5">{form.name.trim()}</span> : '—'}>
              <button type="submit" disabled={isSaving || isChecking} className="auth-primary ml-auto inline-flex min-h-[3.25rem] flex-1 items-center whitespace-nowrap justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-60 lg:w-full">
                {isSaving ? <LoaderCircle aria-hidden="true" className="animate-spin" size={18} /> : <UserPlus aria-hidden="true" size={18} />}{isSaving ? 'Guardando…' : isChecking ? 'Revisando…' : showDuplicateWarning ? 'Registrar igual' : 'Registrar cliente'}
              </button>
            </StickySubmit>
          </form>
        )}
      </div>
    </div>
  )
}

function DuplicateWarning({ matches }) {
  return (
    <section role="alert" className="rounded-2xl bg-amber-50 p-4 text-amber-950 ring-1 ring-amber-200">
      <p className="flex gap-2 text-[15px] font-bold"><CircleAlert aria-hidden="true" className="mt-0.5 shrink-0" size={18} />¿Es la misma persona?</p>
      <p className="mt-1 text-[13px] leading-5">Ya tienes {matches.length === 1 ? 'un cliente' : 'clientes'} con ese {matches.some((customer) => customer.reason === 'phone') ? 'teléfono o nombre' : 'nombre'}. Si es la misma, usa su ficha para que su deuda no quede repartida.</p>
      <ul className="mt-3 space-y-2">
        {matches.map((customer) => (
          <li key={customer.id}>
            <Link to={`/clientes/${customer.id}`} className="flex min-h-11 items-center justify-between gap-3 rounded-xl bg-white px-3 text-[15px] font-bold text-cs-ink ring-1 ring-amber-200 hover:bg-amber-100">
              <span className="min-w-0 truncate">{customer.name}</span>
              <span className="shrink-0 text-[13px] font-medium text-cs-muted">{customer.phone || 'Ver ficha'}</span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[13px] leading-5">Si es otra persona, toca <strong>Registrar igual</strong>.</p>
    </section>
  )
}

function CustomerConfirmation({ customer, onRegisterAnother }) {
  return (
    <section className="mx-auto max-w-xl rounded-3xl bg-cs-surface p-5 text-center shadow-cs-card sm:p-7">
      <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-cs-success-soft text-cs-success"><CircleCheck aria-hidden="true" size={28} /></span>
      <p className="mt-4 text-sm font-bold text-cs-success">Cliente registrado</p>
      <h2 className="mt-1 break-words text-2xl font-extrabold">{customer.name}</h2>
      <p className="mt-2 text-[15px] text-cs-muted">Ya puedes elegirlo al registrar una venta.</p>
      <div className="mt-6 grid gap-2 sm:grid-cols-2">
        <Link to="/ventas/nueva" className="auth-primary inline-flex min-h-[3.25rem] items-center justify-center rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover">Registrar venta</Link>
        <button type="button" onClick={onRegisterAnother} className="summary-card min-h-[3.25rem] rounded-2xl px-5 text-[15px] font-bold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft">Registrar otro cliente</button>
      </div>
    </section>
  )
}

export default NewCustomerPage
