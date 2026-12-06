import { useState } from 'react'
import { Link } from 'react-router-dom'
import PageHeader from '../components/common/PageHeader'
import { usePacaData } from '../context/PacaDataContext'
import { useCash } from '../hooks/useRecords'
import { getBusinessDateKey } from '../utils/dashboardFinancials'
import { formatCurrency } from '../utils/currency'
import { getBusinessTerms } from '../utils/businessProfile'

export default function CashReconciliationPage() {
  const { data } = usePacaData()
  const terms = getBusinessTerms(data.businessProfile)
  const today = getBusinessDateKey(new Date())
  const [form, setForm] = useState({ startDate: today, endDate: today, opening: '', otherIncome: '0', otherOutflows: '0', counted: '', notes: '' })
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const { summary, rows, historyError, save, isLoading, error: dataError } = useCash(form)
  const unknownExpenses = summary?.unknownExpenseCount ?? 0

  async function submit(event) {
    event.preventDefault()
    if (form.endDate < form.startDate || form.endDate > today) return setMessage('Revisa el período del arqueo.')
    if (['opening', 'otherIncome', 'otherOutflows', 'counted'].some((key) => form[key] === '' || !Number.isFinite(Number(form[key])) || Number(form[key]) < 0)) return setMessage('Completa los montos con cero o más córdobas.')
    setSaving(true)
    setMessage('')
    try {
      const row = await save()
      setMessage(`Arqueo guardado. Diferencia: ${formatCurrency(row.difference)}. No modifica ventas ni ganancias.`)
    } catch (error) { setMessage(error.message || 'No fue posible guardar el arqueo.') }
    finally { setSaving(false) }
  }

  return <div>
    <PageHeader title="Arqueo de caja" eyebrow="Control de efectivo" description="Compara el dinero contado con lo que debería quedar en caja." backTo="/mas" />
    <div className="page-content max-w-5xl space-y-5 py-5 md:py-8">
      <p className="rounded-2xl bg-brand-100 p-4 text-sm text-brand-900">Efectivo esperado = saldo inicial + cobros en efectivo + otras entradas − gastos pagados en efectivo − otras salidas. No incluye transferencias, tarjetas ni deudas pendientes. No es la ganancia de una {terms.purchaseSingularLower}.</p>
      <form onSubmit={submit} className="space-y-4 rounded-3xl bg-white p-5 ring-1 ring-slate-100">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Desde"><input className="sale-input" required type="date" max={today} value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></Field>
          <Field label="Hasta"><input className="sale-input" required type="date" min={form.startDate} max={today} value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} /></Field>
          <Money label="Efectivo al inicio del período" name="opening" form={form} setForm={setForm} />
          <Money label="Otras entradas de efectivo" name="otherIncome" form={form} setForm={setForm} />
          <Money label="Otras salidas de efectivo" name="otherOutflows" form={form} setForm={setForm} />
          <Money label="Efectivo contado en caja" name="counted" form={form} setForm={setForm} />
        </div>
        <p className="text-sm text-slate-500">En otras salidas incluye pagos de {terms.purchasePluralLower}, delivery y retiros que realmente pagaste de caja y que no estén registrados como gasto en efectivo. No los cuentes dos veces. El saldo inicial corresponde al inicio de la fecha Desde; las fechas usan hora de Nicaragua.</p>
        <Field label="Notas del arqueo"><textarea className="sale-input" maxLength="1000" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Detalla entradas, retiros y pagos adicionales." /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Metric label="Cobros en efectivo del período" amount={summary?.collected} />
          <Metric label="Gastos en efectivo del período" amount={summary?.cashExpenses} />
          <Metric label="Efectivo esperado" amount={summary?.expected} />
          <Metric label={!summary || form.counted === '' ? 'Diferencia (pendiente de contar)' : summary.difference < 0 ? 'Faltante de caja' : summary.difference > 0 ? 'Sobrante de caja' : 'Caja cuadrada'} amount={!summary ? undefined : form.counted === '' ? null : Math.abs(summary.difference)} />
        </div>
        {unknownExpenses > 0 && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">Hay {unknownExpenses} gastos sin medio de pago. El cálculo es provisional. <Link className="font-bold underline" to="/gastos">Edita esos gastos</Link> antes de guardar.</p>}
        {dataError && <p role="alert" className="text-sm text-red-700">No se cargaron todos los datos. Actualiza la página antes de guardar.</p>}
        {message && <p role="status" className="rounded-xl bg-brand-50 p-3 text-sm">{message}</p>}
        <button disabled={saving || isLoading || !summary || Boolean(dataError) || unknownExpenses > 0} className="min-h-12 rounded-xl bg-brand-900 px-5 font-bold text-white disabled:opacity-50">{saving ? 'Guardando…' : 'Guardar arqueo'}</button>
      </form>
      <section className="space-y-3">
        <h2 className="text-lg font-extrabold">Últimos 20 arqueos</h2>
        <p className="text-xs text-slate-500">Cada registro conserva los valores al guardarlo, hasta ese momento si incluye hoy. Los nuevos cobros o correcciones no cambian arqueos anteriores; puedes guardar uno nuevo para comparar.</p>
        {historyError && <p role="alert" className="text-sm text-red-700">{historyError}</p>}
        {rows.map((row) => <article key={row.id} className="rounded-2xl bg-white p-4 ring-1 ring-slate-100">
          <h3 className="font-bold">{row.startDate} a {row.endDate}</h3>
          <p className="text-xs text-slate-500">{new Date(row.createdAt).toLocaleString('es-NI', { timeZone: 'America/Managua' })}</p>
          <p className="mt-2 text-sm">Esperado: {formatCurrency(row.expectedAmount)} · Contado: {formatCurrency(row.countedAmount)} · Diferencia: {formatCurrency(row.difference)}</p>
          {row.notes && <p className="mt-2 break-words text-sm text-slate-500">{row.notes}</p>}
        </article>)}
        {!rows.length && !historyError && <p className="text-sm text-slate-500">Todavía no hay arqueos guardados.</p>}
      </section>
    </div>
  </div>
}
function Field({ label, children }) { return <label className="block text-sm font-bold"><span className="mb-2 block">{label}</span>{children}</label> }
function Money({ label, name, form, setForm }) { return <Field label={label}><input className="sale-input" required type="number" inputMode="decimal" enterKeyHint="done" min="0" step="0.01" value={form[name]} onChange={(e) => setForm({ ...form, [name]: e.target.value })} /></Field> }
function Metric({ label, amount }) { return <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-2 text-lg font-extrabold">{amount === undefined ? '…' : amount === null ? 'Por contar' : formatCurrency(amount)}</p></div> }
