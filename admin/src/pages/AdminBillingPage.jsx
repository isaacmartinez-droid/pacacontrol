import { CalendarClock, CheckCircle2, CircleDollarSign, CreditCard, FlaskConical, Gift, History, LoaderCircle, Plus, TimerReset } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { formatAdminDate, EmptyPanel, ErrorPanel, LoadingPanel, MetricCard, PageHeading } from '../components/AdminUi'
import { useAdminData } from '../AdminDataContext'
import { PaymentReportsPanel, PaymentSettingsPanel } from '../components/PaymentReportsPanel'

const planLabels = { standard_monthly: 'Mensualidad', founder_monthly: 'Fundador', demo: 'Demo' }
const statusLabels = { trial: 'Prueba', active: 'Activa', grace: 'En gracia', suspended: 'Suspendida', closed: 'Cerrada' }
const entryLabels = { payment_confirmed: 'Pago confirmado', credit_applied: 'Crédito aplicado', period_extended: 'Período extendido', charge_scheduled: 'Cargo programado', adjustment: 'Ajuste', account_suspended: 'Cuenta suspendida', account_reactivated: 'Cuenta reactivada' }

function money(cents, currency = 'NIO') {
  return new Intl.NumberFormat('es-NI', { style: 'currency', currency, minimumFractionDigits: 2 }).format(cents / 100)
}

function AdminBillingPage() {
  const { commercialAccounts, commercialError, isLoading, error, reload, listBillingEntries, confirmPayment, applyCredit, extendPeriod, paymentReports, paymentSettings, paymentsError, approvePaymentReport, rejectPaymentReport, savePaymentSettings } = useAdminData()
  const [selected, setSelected] = useState(null)
  const now = Date.now()
  const summary = useMemo(() => commercialAccounts.reduce((total, account) => {
    total.expected += account.billingStatus === 'closed' || account.planCode === 'demo' ? 0 : account.monthlyAmountCents
    total.trials += account.billingStatus === 'trial' ? 1 : 0
    total.grace += account.billingStatus === 'grace' ? 1 : 0
    total.suspended += account.billingStatus === 'suspended' ? 1 : 0
    return total
  }, { expected: 0, trials: 0, grace: 0, suspended: 0 }), [commercialAccounts])
  const ordered = [...commercialAccounts].sort((a, b) => dueAt(a) - dueAt(b))

  return (
    <div className="space-y-6">
      <PageHeading eyebrow="Operación comercial" title="Cobros y finanzas" description="Las fechas, pagos, créditos y extensiones se registran en un libro inmutable. No se almacenan datos sensibles de pago." />
      {error && <ErrorPanel message={error} onRetry={reload} />}
      {commercialError && <ErrorPanel message={`Falta preparar Cobros: ${commercialError}`} onRetry={reload} />}
      {paymentsError && <ErrorPanel message={`Falta preparar los avisos de pago: ${paymentsError}`} onRetry={reload} />}
      {isLoading && commercialAccounts.length === 0 ? <LoadingPanel /> : (
        <>
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard label="Ingreso mensual esperado" value={money(summary.expected)} detail="Según condiciones comerciales activas" icon={CreditCard} tone="emerald" />
            <MetricCard label="Pruebas" value={summary.trials} detail="Cuentas aún en periodo de prueba" icon={FlaskConical} tone="brand" />
            <MetricCard label="En gracia" value={summary.grace} detail="Requieren seguimiento antes de suspender" icon={CalendarClock} tone="amber" />
            <MetricCard label="Suspendidas" value={summary.suspended} detail="No pueden realizar nuevas operaciones" icon={CircleDollarSign} tone="red" />
          </section>

          {!paymentsError && <PaymentReportsPanel reports={paymentReports} onApprove={approvePaymentReport} onReject={rejectPaymentReport} />}

          <section className="rounded-2xl bg-white shadow-soft ring-1 ring-slate-100">
            <div className="border-b border-slate-100 p-5"><h2 className="text-lg font-extrabold text-slate-950">Cuentas comerciales</h2><p className="mt-1 text-sm font-medium text-slate-500">Selecciona una cuenta para registrar una operación o consultar su libro.</p></div>
            {ordered.length ? <div className="divide-y divide-slate-100">{ordered.map((account) => {
              const due = dueDate(account)
              const overdue = due && new Date(due).getTime() < now
              return <button key={account.ownerId} type="button" onClick={() => setSelected(account)} className="grid w-full gap-2 p-4 text-left hover:bg-slate-50 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center sm:px-5"><div><p className="font-extrabold text-slate-950">{account.displayName}</p><p className="mt-1 text-xs font-semibold text-slate-500">{planLabels[account.planCode] || account.planCode} · {money(account.monthlyAmountCents, account.currencyCode)}</p></div><span className={`w-fit rounded-full px-2.5 py-1 text-xs font-extrabold ${overdue ? 'bg-red-50 text-red-800' : account.billingStatus === 'grace' ? 'bg-amber-50 text-amber-800' : 'bg-brand-50 text-brand-800'}`}>{statusLabels[account.billingStatus] || account.billingStatus}</span><p className="text-sm font-bold text-slate-700 sm:min-w-44 sm:text-right">{due ? formatAdminDate(due) : 'Sin vencimiento'}</p></button>
            })}</div> : <div className="p-5"><EmptyPanel title="Sin cuentas comerciales" description="Las nuevas cuentas aparecerán aquí cuando completen su activación." /></div>}
          </section>

          {!paymentsError && <PaymentSettingsPanel settings={paymentSettings} onSave={savePaymentSettings} />}
        </>
      )}
      {selected && <BillingDialog account={selected} onClose={() => setSelected(null)} listEntries={listBillingEntries} confirmPayment={confirmPayment} applyCredit={applyCredit} extendPeriod={extendPeriod} />}
    </div>
  )
}

function dueDate(account) { return account.currentPeriodEndsAt || account.trialEndsAt }
function dueAt(account) { return new Date(dueDate(account) || '2999-01-01').getTime() }

function BillingDialog({ account, onClose, listEntries, confirmPayment, applyCredit, extendPeriod }) {
  const [entries, setEntries] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [action, setAction] = useState('payment')
  const [form, setForm] = useState({ method: 'transfer', reference: '', reason: '', note: '', days: '3' })

  async function reloadEntries() {
    setLoading(true)
    try { setEntries(await listEntries(account.ownerId)); setError('') } catch (nextError) { setError(nextError?.message || 'No pudimos consultar el libro.') } finally { setLoading(false) }
  }
  useEffect(() => { reloadEntries() }, [account.ownerId])

  async function submit(event) {
    event.preventDefault()
    setSaving(true); setError('')
    try {
      const payload = { ownerId: account.ownerId, internalNote: form.note, requestId: crypto.randomUUID() }
      if (action === 'payment') await confirmPayment({ ...payload, paymentMethod: form.method, paymentReference: form.reference })
      if (action === 'credit') await applyCredit({ ...payload, reason: form.reason })
      if (action === 'extend') await extendPeriod({ ...payload, days: form.days, reason: form.reason })
      setForm({ method: 'transfer', reference: '', reason: '', note: '', days: '3' })
      await reloadEntries()
    } catch (nextError) { setError(nextError?.message || 'No pudimos guardar el movimiento.') } finally { setSaving(false) }
  }

  return <div role="presentation" className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/70 p-4"><section role="dialog" aria-modal="true" aria-label="Libro de cobros" className="mx-auto my-4 w-full max-w-3xl rounded-3xl bg-white p-5 shadow-2xl sm:p-6"><div className="flex items-start justify-between gap-4"><div><p className="text-xs font-extrabold uppercase tracking-wide text-brand-700">Libro comercial</p><h2 className="mt-1 text-xl font-extrabold text-slate-950">{account.displayName}</h2><p className="mt-1 text-sm font-semibold text-slate-500">{planLabels[account.planCode]} · vence {dueDate(account) ? formatAdminDate(dueDate(account)) : 'sin fecha'}</p></div><button type="button" onClick={onClose} className="min-h-10 rounded-xl px-3 text-sm font-extrabold text-slate-600 hover:bg-slate-100">Cerrar</button></div>{error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-800">{error}</p>}<form onSubmit={submit} className="mt-5 rounded-2xl bg-slate-50 p-4"><div className="flex flex-wrap gap-2"><ActionButton active={action === 'payment'} onClick={() => setAction('payment')} icon={CheckCircle2}>Confirmar pago</ActionButton><ActionButton active={action === 'credit'} onClick={() => setAction('credit')} icon={Gift}>Aplicar crédito</ActionButton><ActionButton active={action === 'extend'} onClick={() => setAction('extend')} icon={TimerReset}>Extender</ActionButton></div><div className="mt-4 grid gap-3 sm:grid-cols-2">{action === 'payment' && <><label className="text-xs font-extrabold uppercase tracking-wide text-slate-500">Método<select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })} className="sale-input mt-2 normal-case"><option value="transfer">Transferencia</option><option value="cash">Efectivo</option><option value="other">Otro</option></select></label><label className="text-xs font-extrabold uppercase tracking-wide text-slate-500">Referencia mínima<input required minLength="3" maxLength="120" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} className="sale-input mt-2 normal-case" placeholder="Folio o recibo" /></label></>}{action !== 'payment' && <label className="text-xs font-extrabold uppercase tracking-wide text-slate-500">Motivo<input required minLength="3" maxLength="120" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className="sale-input mt-2 normal-case" placeholder={action === 'credit' ? 'Ej. referido completó su primer período' : 'Ej. incidencia de soporte'} /></label>}{action === 'extend' && <label className="text-xs font-extrabold uppercase tracking-wide text-slate-500">Días<input required type="number" min="1" max="31" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} className="sale-input mt-2 normal-case" /></label>}<label className="text-xs font-extrabold uppercase tracking-wide text-slate-500 sm:col-span-2">Nota interna opcional<textarea value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} maxLength="500" rows="2" className="sale-input mt-2 min-h-20 resize-y normal-case" /></label></div><button disabled={saving} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-950 px-4 text-sm font-extrabold text-white disabled:opacity-60">{saving ? <LoaderCircle className="animate-spin" size={17} /> : <Plus size={17} />}{action === 'payment' ? 'Confirmar pago' : action === 'credit' ? 'Aplicar crédito' : 'Extender período'}</button></form><section className="mt-5"><div className="flex items-center gap-2"><History size={18} className="text-brand-700" /><h3 className="font-extrabold text-slate-950">Historial inmutable</h3></div>{loading ? <LoadingPanel label="Cargando movimientos…" /> : entries.length ? <div className="mt-3 divide-y rounded-2xl ring-1 ring-slate-200">{entries.map((entry) => <div key={entry.id} className="grid gap-1 p-3 sm:grid-cols-[minmax(0,1fr)_auto]"><div><p className="text-sm font-extrabold text-slate-900">{entryLabels[entry.type] || entry.type}{entry.amountCents ? ` · ${money(entry.amountCents, entry.currencyCode)}` : ''}</p><p className="mt-1 text-xs font-semibold text-slate-500">{entry.internalNote || entry.paymentReference || 'Sin nota'}{entry.periodEndsAt ? ` · hasta ${formatAdminDate(entry.periodEndsAt)}` : ''}</p></div><p className="text-xs font-bold text-slate-500 sm:text-right">{formatAdminDate(entry.createdAt)}</p></div>)}</div> : <div className="mt-3"><EmptyPanel title="Sin movimientos" description="Aún no se ha confirmado ningún cobro o crédito." /></div>}</section></section></div>
}

function ActionButton({ active, onClick, icon: Icon, children }) { return <button type="button" onClick={onClick} className={`inline-flex min-h-10 items-center gap-2 rounded-xl px-3 text-sm font-extrabold ${active ? 'bg-brand-950 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200'}`}><Icon size={16} />{children}</button> }

export default AdminBillingPage
