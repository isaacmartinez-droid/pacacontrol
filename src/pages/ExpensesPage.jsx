import { useState } from 'react'
import { ChevronDown, LoaderCircle, Save } from 'lucide-react'
import FitAmount from '../components/common/FitAmount'
import DownloadMenu from '../components/export/DownloadMenu'
import LoadMore from '../components/common/LoadMore'
import { isApiConfigured } from '../lib/api'
import { fetchAllItems, fetchExpenses } from '../lib/apiResources'
import LoadNotice from '../components/common/LoadNotice'
import PageHeader from '../components/common/PageHeader'
import { Card, Field, MoneyField } from '../components/sales/SaleFormParts'

import { usePacaData } from '../context/PacaDataContext'
import { formatCurrency } from '../utils/currency'
import { getBusinessDateKey } from '../utils/dashboardFinancials'
import { expenseCategories } from '../utils/expensePlanning'
import { useExpenses } from '../hooks/useExpenses'
import { usePurchaseOptions } from '../hooks/usePurchases'
import { getBusinessTerms } from '../utils/businessProfile'
import { friendlyErrorMessage } from '../utils/errorMessages'

const today = () => getBusinessDateKey(new Date())
const initialExpense = () => ({ concept: '', amount: '', expenseDate: today(), category: 'supplies', paymentMethod: 'cash', baleId: '', notes: '' })

export default function ExpensesPage() {
  const { data } = usePacaData()
  const { options: bales } = usePurchaseOptions()
  const terms = getBusinessTerms(data.businessProfile)
  const [month, setMonth] = useState(today().slice(0, 7))
  const [form, setForm] = useState(initialExpense)
  const [commitment, setCommitment] = useState({ concept: '', category: 'utilities', monthlyAmount: '' })
  const [saving, setSaving] = useState('')
  const [message, setMessage] = useState('')
  const source = useExpenses(month)
  const { movements, monthlyExpenses, isLoading, createExpense, updateExpense, saveMonthlyExpense, setMonthlyExpenseActive } = source
  const summary = source.summary ?? { spent: 0, reserve: 0, netResult: 0, movementCount: 0 }
  const days = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()
  const categoryLabel = (id) => expenseCategories.find((item) => item.id === id)?.label ?? 'Otros'

  async function submitExpense(event) {
    event.preventDefault()
    if (!form.concept.trim() || !(Number(form.amount) > 0) || !form.expenseDate) return setMessage('Escribe un concepto, fecha y monto mayor que cero.')
    setSaving('expense')
    setMessage('')
    try {
      const values = { ...form, amount: Number(form.amount) }
      if (form.id) await updateExpense(form.id, values)
      else await createExpense(values)
      setMonth(form.expenseDate.slice(0, 7))
      setForm(initialExpense())
      setMessage(form.id ? 'Gasto corregido. Los reportes y el historial se actualizaron.' : 'Gasto registrado. Ya se descontó del resultado del mes.')
    } catch (error) { setMessage(friendlyErrorMessage(error, 'No fue posible guardar el gasto.')) }
    finally { setSaving('') }
  }

  async function submitCommitment(event) {
    event.preventDefault()
    if (!commitment.concept.trim() || !(Number(commitment.monthlyAmount) > 0)) return setMessage('Escribe el concepto y cuánto necesitas reservar al mes.')
    setSaving('budget')
    setMessage('')
    try {
      await saveMonthlyExpense({ ...commitment, monthlyAmount: Number(commitment.monthlyAmount) })
      setCommitment({ concept: '', category: 'utilities', monthlyAmount: '' })
      setMessage('Meta mensual guardada. No genera un gasto hasta que registres el pago real.')
    } catch (error) { setMessage(friendlyErrorMessage(error, 'No fue posible guardar la meta mensual.')) }
    finally { setSaving('') }
  }

  async function toggleCommitment(item) {
    setSaving(item.id)
    setMessage('')
    try { await setMonthlyExpenseActive(item, !item.isActive) }
    catch (error) { setMessage(friendlyErrorMessage(error, 'No fue posible cambiar la meta.')) }
    finally { setSaving('') }
  }

  const monthName = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1).toLocaleDateString('es-NI', { month: 'long', year: 'numeric' })
  const afterExpenses = summary.netResult
  const expenseColumns = [
    { key: 'expenseDate', label: 'Fecha', type: 'date' },
    { key: 'concept', label: 'Concepto' },
    { key: 'category', label: 'Tipo', value: (expense) => categoryLabel(expense.category) },
    { key: 'paymentMethod', label: 'Pago', value: (expense) => expensePaymentLabels[expense.paymentMethod] ?? 'Sin especificar' },
    { key: 'bale', label: terms.purchaseSingular, pdf: false, value: (expense) => (expense.baleId ? bales.find((bale) => bale.id === expense.baleId)?.code ?? '' : '') },
    { key: 'notes', label: 'Notas', pdf: false },
    { key: 'amount', label: 'Monto', type: 'money', total: true },
  ]
  // Todos los gastos del mes, aunque la lista solo haya cargado una página.
  const getReport = async () => ({
    title: 'Gastos', fileBase: 'gastos', filterLabel: monthName.replace(/^./, (c) => c.toUpperCase()), columns: expenseColumns,
    rows: isApiConfigured ? await fetchAllItems(fetchExpenses, { month }) : movements,
  })
  const isError = /^(Escribe|No fue posible)/.test(message)

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Gastos" backTo="/mas" actions={<DownloadMenu getReport={getReport} />} />
      <div className="page-content space-y-4 pb-5 pt-3 md:pb-8">
        {(!source.isReady || source.error) && <LoadNotice error={source.error} onRetry={source.refetch} label="Cargando gastos…" />}
        <section hidden={!source.isReady} aria-label="Resumen del mes" className="rounded-3xl bg-cs-panel p-5 text-white sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs font-bold uppercase tracking-[0.06em] text-cs-on-panel-muted">Gastaste en {monthName}</p>
            <label className="flex items-center gap-2 text-[13px] font-semibold text-cs-on-panel-muted">
              <span>Mes a consultar</span>
              <input className="min-h-11 rounded-xl bg-white/10 px-3 text-sm font-bold text-white outline-none ring-1 ring-white/20 [color-scheme:dark] focus-visible:ring-2 focus-visible:ring-white" type="month" required value={month} onChange={(event) => { if (event.target.value) setMonth(event.target.value) }} />
            </label>
          </div>
          <FitAmount as="p" minSize={20} className="mt-2 text-[2.5rem] font-extrabold leading-[2.75rem] tracking-tight tabular-nums">{formatCurrency(summary.spent)}</FitAmount>
          <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-2xl bg-white/10">
            <div className="min-w-0 bg-cs-panel/60 px-4 py-3">
              <dt className="text-xs font-semibold text-cs-on-panel-muted">Meta mensual para gastos</dt>
              <FitAmount as="dd" className="mt-0.5 text-lg font-extrabold leading-7 tabular-nums">{formatCurrency(summary.reserve)}</FitAmount>
              <dd className="text-xs text-cs-on-panel-muted">{formatCurrency(summary.reserve / days)} por día</dd>
            </div>
            <div className="min-w-0 bg-cs-panel/60 px-4 py-3">
              <dt className="text-xs font-semibold text-cs-on-panel-muted">Resultado después de gastos</dt>
              <FitAmount as="dd" className="mt-0.5 text-lg font-extrabold leading-7 tabular-nums">{afterExpenses < 0 ? '−' : ''}{formatCurrency(Math.abs(afterExpenses))}</FitAmount>
              <dd className="text-xs text-cs-on-panel-muted">Ganancia estimada − gastos</dd>
            </div>
          </dl>
        </section>

        {message && <p role="status" className={`rounded-2xl p-3 text-sm font-semibold ${isError ? 'bg-cs-danger-soft text-cs-danger' : 'bg-cs-success-soft text-cs-success'}`}>{message}</p>}

        <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-6">
          <form onSubmit={submitExpense}>
            <Card title={form.id ? 'Editar gasto pagado' : 'Agregar gasto pagado'}>
              <div className="space-y-3">
                <Field label="Concepto"><input className="auth-input" required maxLength="160" placeholder="Ej. bolsas, cinta, luz" value={form.concept} onChange={(event) => setForm({ ...form, concept: event.target.value })} /></Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <MoneyField label="Monto en córdobas" min="0.01" required value={form.amount} onChange={(amount) => setForm({ ...form, amount })} />
                  <Field label="Fecha del pago"><input className="auth-input" type="date" required value={form.expenseDate} onChange={(event) => setForm({ ...form, expenseDate: event.target.value })} /></Field>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Category value={form.category} onChange={(category) => setForm({ ...form, category })} />
                  <Field label="Medio de pago del gasto"><select className="auth-input" value={form.paymentMethod} onChange={(event) => setForm({ ...form, paymentMethod: event.target.value })}>{Object.entries(expensePaymentLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
                </div>
                <Field label={`Asignar a una ${terms.purchaseSingularLower} (opcional)`}><select className="auth-input" value={form.baleId ?? ''} onChange={(event) => setForm({ ...form, baleId: event.target.value })}><option value="">Gasto general del negocio</option>{bales.filter((bale) => !bale.isArchived || bale.id === form.baleId).map((bale) => <option key={bale.id} value={bale.id}>{bale.code}{bale.isArchived ? ' (en archivo)' : ''}</option>)}</select></Field>
                <Field label="Notas"><textarea className="auth-input min-h-20 resize-y py-3" rows="2" maxLength="1000" value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field>
                <div className="flex flex-wrap items-center gap-2">
                  <Submit disabled={Boolean(saving) || isLoading} saving={saving === 'expense'} text={form.id ? 'Guardar cambios del gasto' : 'Guardar gasto pagado'} />
                  {form.id && <button type="button" disabled={Boolean(saving)} onClick={() => setForm(initialExpense())} className="summary-card min-h-11 rounded-xl px-3 text-sm font-bold text-cs-muted hover:text-cs-ink">Cancelar edición del gasto</button>}
                </div>
                <details className="group">
                  <summary className="summary-card flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-xl text-[13px] font-bold text-cs-accent"><ChevronDown aria-hidden="true" className="transition group-open:rotate-180" size={16} />¿Qué cuenta como gasto?</summary>
                  <p className="pb-1 text-[13px] leading-5 text-cs-muted">Solo los gastos registrados se descuentan de la ganancia. Las metas son un presupuesto, no pagos automáticos ni dinero apartado. Si algo ya está incluido en el costo de una {terms.purchaseSingularLower}, no lo registres de nuevo.</p>
                </details>
              </div>
            </Card>
          </form>

          <Card title="Metas mensuales">
            <p className="-mt-1 mb-3 text-[13px] leading-5 text-cs-muted">Ej. luz C$500 y bolsas C$300: necesitas apartar C$800 cada mes. Puedes pausar una meta sin borrarla.</p>
            <form onSubmit={submitCommitment} className="space-y-3">
              <Field label="Concepto habitual"><input className="auth-input" required maxLength="160" placeholder="Ej. luz del local" value={commitment.concept} onChange={(event) => setCommitment({ ...commitment, concept: event.target.value })} /></Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <MoneyField label="Cuánto reservar cada mes" min="0.01" required value={commitment.monthlyAmount} onChange={(monthlyAmount) => setCommitment({ ...commitment, monthlyAmount })} />
                <Category value={commitment.category} onChange={(category) => setCommitment({ ...commitment, category })} />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Submit disabled={Boolean(saving) || isLoading} saving={saving === 'budget'} text={commitment.id ? 'Guardar cambios de la meta' : 'Agregar meta mensual'} />
                {commitment.id && <button type="button" onClick={() => setCommitment({ concept: '', category: 'utilities', monthlyAmount: '' })} className="summary-card min-h-11 rounded-xl px-3 text-sm font-bold text-cs-muted hover:text-cs-ink">Cancelar edición</button>}
              </div>
            </form>
            {monthlyExpenses.length > 0 && (
              <ul className="mt-4 divide-y divide-cs-line rounded-2xl bg-cs-sunken px-3">
                {monthlyExpenses.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <span className="min-w-0"><b className={`block truncate text-[15px] ${item.isActive ? '' : 'text-cs-muted'}`}>{item.concept}</b><span className="text-[13px] text-cs-muted">{formatCurrency(item.monthlyAmount)} / mes · {item.isActive ? 'Vigente' : 'Pausada'}</span></span>
                    <span className="flex gap-1">
                      <button type="button" disabled={Boolean(saving)} onClick={() => setCommitment({ id: item.id, concept: item.concept, category: item.category, monthlyAmount: item.monthlyAmount })} className="summary-card min-h-11 rounded-xl px-3 text-[13px] font-bold text-cs-accent hover:bg-cs-surface">Editar</button>
                      <button type="button" disabled={Boolean(saving)} onClick={() => toggleCommitment(item)} className="summary-card min-h-11 rounded-xl px-3 text-[13px] font-bold text-cs-muted hover:bg-cs-surface disabled:opacity-50">{item.isActive ? 'Pausar' : 'Activar'}</button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <section aria-labelledby="movements-title" className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
          <h2 id="movements-title" className="text-[17px] font-bold">Gastos de {monthName} <span className="text-cs-muted">({source.summary ? summary.movementCount : '…'})</span></h2>
          {movements.length === 0 ? (source.isLoadingMovements || source.error ? null : <p className="mt-3 rounded-2xl bg-cs-sunken p-4 text-[15px] text-cs-muted">No hay gastos registrados en este mes.</p>) : (
            <ul className="mt-2 divide-y divide-cs-line">
              {movements.map((expense) => (
                <li key={expense.id} className="flex items-start justify-between gap-3 py-3">
                  <span className="min-w-0">
                    <b className="block break-words text-[15px]">{expense.concept}</b>
                    <span className="block text-[13px] text-cs-muted">{expense.dateLabel} · {categoryLabel(expense.category)} · {expensePaymentLabels[expense.paymentMethod] ?? 'Sin especificar'}{expense.baleId ? ' · ' + (bales.find((bale) => bale.id === expense.baleId)?.code ?? terms.purchaseSingular) : ''}</span>
                    {expense.notes && <span className="mt-0.5 block break-words text-[13px] text-cs-muted">{expense.notes}</span>}
                  </span>
                  <span className="shrink-0 text-right">
                    <b className="block text-[15px] tabular-nums">{formatCurrency(expense.amount)}</b>
                    <button type="button" disabled={Boolean(saving)} onClick={() => { setForm({ ...expense, baleId: expense.baleId ?? '', paymentMethod: expense.paymentMethod ?? 'unknown' }); setMessage(''); window.scrollTo({ top: 0, behavior: 'smooth' }) }} className="summary-card min-h-11 rounded-xl px-1 text-[13px] font-bold text-cs-accent">Editar gasto</button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <LoadMore list={source.list} label="Cargar más gastos" />
        </section>
      </div>
    </div>
  )
}
const expensePaymentLabels = { cash: 'Efectivo', transfer: 'Transferencia', card: 'Tarjeta', other: 'Otro (fuera de caja)', unknown: 'Sin especificar' }
function Category({ value, onChange }) { return <Field label="Tipo de gasto"><select className="auth-input" value={value} onChange={(event) => onChange(event.target.value)}>{expenseCategories.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></Field> }
function Submit({ disabled, saving, text }) { return <button disabled={disabled} className="auth-primary inline-flex min-h-12 items-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-60">{saving ? <LoaderCircle aria-hidden="true" size={18} className="animate-spin" /> : <Save aria-hidden="true" size={18} />}{saving ? 'Guardando…' : text}</button> }
