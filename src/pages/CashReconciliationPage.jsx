import { useEffect, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { Link } from 'react-router-dom'
import FitAmount from '../components/common/FitAmount'
import PageHeader from '../components/common/PageHeader'
import { Card, Field, MoneyField } from '../components/sales/SaleFormParts'

import { usePacaData } from '../context/PacaDataContext'
import { getSupabaseClient } from '../lib/supabaseClient'
import { getBusinessDateKey } from '../utils/dashboardFinancials'
import { calculateCashReconciliation } from '../utils/cashReconciliation'
import { formatCurrency } from '../utils/currency'
import { getBusinessTerms } from '../utils/businessProfile'
import { friendlyErrorMessage } from '../utils/errorMessages'

export default function CashReconciliationPage() {
  const { data, isLoading, error: dataError } = usePacaData()
  const terms = getBusinessTerms(data.businessProfile)
  const today = getBusinessDateKey(new Date())
  const [form, setForm] = useState({ startDate: today, endDate: today, opening: '', otherIncome: '0', otherOutflows: '0', counted: '', notes: '' })
  const [rows, setRows] = useState([])
  const [message, setMessage] = useState('')
  const [historyError, setHistoryError] = useState('')
  const [saving, setSaving] = useState(false)
  const summary = calculateCashReconciliation(data, form)

  useEffect(() => {
    let cancelled = false
    getSupabaseClient().from('cash_reconciliations').select('*').order('created_at', { ascending: false }).limit(20)
      .then(({ data: result, error }) => {
        if (cancelled) return
        if (error) setHistoryError('No se pudo cargar el historial. Comprueba que la actualización SQL de arqueos esté instalada.')
        else setRows(result ?? [])
      }).catch(() => { if (!cancelled) setHistoryError('No se pudo cargar el historial de arqueos.') })
    return () => { cancelled = true }
  }, [])

  async function submit(event) {
    event.preventDefault()
    if (form.endDate < form.startDate || form.endDate > today) return setMessage('Revisa el período del arqueo.')
    if (['opening', 'otherIncome', 'otherOutflows', 'counted'].some((key) => form[key] === '' || !Number.isFinite(Number(form[key])) || Number(form[key]) < 0)) return setMessage('Completa los montos con cero o más córdobas.')
    setSaving(true)
    setMessage('')
    try {
      const { data: result, error } = await getSupabaseClient().rpc('save_cash_reconciliation', {
        p_start_date: form.startDate, p_end_date: form.endDate, p_opening: Number(form.opening),
        p_other_income: Number(form.otherIncome), p_other_outflows: Number(form.otherOutflows),
        p_counted: Number(form.counted), p_notes: form.notes.trim() || null,
      })
      if (error) throw error
      const row = Array.isArray(result) ? result[0] : result
      setRows((previous) => [row, ...previous].slice(0, 20))
      setHistoryError('')
      setMessage(`Arqueo guardado. Diferencia: ${formatCurrency(row.difference)}. No modifica ventas ni ganancias.`)
    } catch (error) { setMessage(friendlyErrorMessage(error, 'No fue posible guardar el arqueo.')) }
    finally { setSaving(false) }
  }

  const counted = form.counted !== ''
  const resultLabel = !counted ? 'Diferencia (pendiente de contar)' : summary.difference < 0 ? 'Faltante de caja' : summary.difference > 0 ? 'Sobrante de caja' : 'Caja cuadrada'
  const resultTone = !counted ? 'bg-cs-sunken text-cs-muted' : summary.difference === 0 ? 'bg-cs-success-soft text-cs-success' : 'bg-amber-50 text-amber-900'
  const isError = message && !message.startsWith('Arqueo guardado')
  const set = (name) => (value) => setForm({ ...form, [name]: value })

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Arqueo de caja" backTo="/mas" />
      <div className="page-content space-y-4 pb-5 pt-3 md:pb-8">
        <form onSubmit={submit} className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,24rem)] lg:gap-6">
          <div className="min-w-0 space-y-4">
            <Card title="¿Qué período cuentas?">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Desde"><input className="auth-input" required type="date" max={today} value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></Field>
                <Field label="Hasta"><input className="auth-input" required type="date" min={form.startDate} max={today} value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} /></Field>
              </div>
              <p className="mt-2 text-[13px] leading-5 text-cs-muted">El efectivo inicial es el que había al empezar el día “Desde”. Las fechas usan hora de Nicaragua.</p>
            </Card>
            <Card title="Efectivo que no viene de ventas">
              <div className="space-y-3">
                <MoneyField label="Efectivo al inicio del período" required value={form.opening} onChange={set('opening')} />
                <div className="grid gap-3 sm:grid-cols-2">
                  <MoneyField label="Otras entradas de efectivo" required value={form.otherIncome} onChange={set('otherIncome')} />
                  <MoneyField label="Otras salidas de efectivo" required value={form.otherOutflows} onChange={set('otherOutflows')} />
                </div>
                <p className="text-[13px] leading-5 text-cs-muted">En otras salidas van pagos de {terms.purchasePluralLower}, delivery y retiros que pagaste de la caja y que no registraste como gasto en efectivo. No los cuentes dos veces.</p>
                <Field label="Notas del arqueo"><textarea className="auth-input min-h-20 resize-y py-3" maxLength="1000" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Detalla entradas, retiros y pagos adicionales." /></Field>
              </div>
            </Card>
          </div>

          <aside className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5 lg:sticky lg:top-6">
            <h2 className="text-[17px] font-bold">Cuenta de la caja</h2>
            <dl className="mt-3 space-y-2 text-[15px]">
              <Row label="Efectivo al inicio" value={Number(form.opening) || 0} />
              <Row label="+ Cobros en efectivo del período" value={summary.collected} />
              <Row label="+ Otras entradas" value={Number(form.otherIncome) || 0} />
              <Row label="− Gastos en efectivo del período" value={summary.cashExpenses} />
              <Row label="− Otras salidas" value={Number(form.otherOutflows) || 0} />
            </dl>
            <div className="mt-3 flex items-baseline justify-between gap-3 rounded-2xl bg-cs-panel px-4 py-3 text-white">
              <span className="text-[13px] font-semibold text-cs-on-panel-muted">Efectivo esperado</span>
              <FitAmount className="text-xl font-extrabold leading-7 tabular-nums">{formatCurrency(summary.expected)}</FitAmount>
            </div>
            <div className="mt-4"><MoneyField label="Efectivo contado en caja" required value={form.counted} onChange={set('counted')} /></div>
            <div className={`mt-3 flex items-baseline justify-between gap-3 rounded-2xl px-4 py-3 ${resultTone}`}>
              <span className="text-[13px] font-bold">{resultLabel}</span>
              <b className="text-lg tabular-nums">{counted ? formatCurrency(Math.abs(summary.difference)) : 'Por contar'}</b>
            </div>
            <p className="mt-2 text-xs leading-5 text-cs-muted">No incluye transferencias, tarjetas ni deudas pendientes. No es la ganancia.</p>
            {summary.unknownExpenses.length > 0 && <p role="alert" className="mt-3 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">Hay {summary.unknownExpenses.length} gastos sin medio de pago. El cálculo es provisional. <Link className="font-bold underline" to="/gastos">Edita esos gastos</Link> antes de guardar.</p>}
            {dataError && <p role="alert" className="mt-3 rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger">No se cargaron todos los datos. Actualiza la página antes de guardar.</p>}
            {message && <p role="status" className={`mt-3 rounded-2xl p-3 text-sm font-semibold ${isError ? 'bg-cs-danger-soft text-cs-danger' : 'bg-cs-success-soft text-cs-success'}`}>{message}</p>}
            <button disabled={saving || isLoading || Boolean(dataError) || summary.unknownExpenses.length > 0} className="auth-primary mt-4 inline-flex min-h-[3.25rem] w-full items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-60">{saving && <LoaderCircle aria-hidden="true" className="animate-spin" size={18} />}{saving ? 'Guardando…' : 'Guardar arqueo'}</button>
          </aside>
        </form>

        <section aria-labelledby="cash-history-title" className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
          <h2 id="cash-history-title" className="text-[17px] font-bold">Últimos arqueos</h2>
          <p className="mt-1 text-[13px] leading-5 text-cs-muted">Cada arqueo guarda los valores del momento. Si después hay cobros o correcciones, no cambia; guarda uno nuevo para comparar.</p>
          {historyError && <p role="alert" className="mt-3 rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger">{historyError}</p>}
          {!rows.length && !historyError ? <p className="mt-3 rounded-2xl bg-cs-sunken p-4 text-[15px] text-cs-muted">Todavía no hay arqueos guardados.</p> : (
            <ul className="mt-2 divide-y divide-cs-line">
              {rows.map((row) => (
                <li key={row.id} className="py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <b className="text-[15px]">{row.start_date === row.end_date ? row.start_date : `${row.start_date} a ${row.end_date}`}</b>
                    <span className={`text-[13px] font-bold ${Number(row.difference) === 0 ? 'text-cs-success' : 'text-amber-800'}`}>{Number(row.difference) === 0 ? 'Cuadrada' : Number(row.difference) < 0 ? 'Faltante' : 'Sobrante'}</span>
                  </div>
                  <p className="text-[13px] text-cs-muted">Esperado: {formatCurrency(row.expected_amount)} · Contado: {formatCurrency(row.counted_amount)} · Diferencia: {formatCurrency(row.difference)}</p>
                  <p className="text-xs text-cs-muted">Guardado {new Date(row.created_at).toLocaleString('es-NI', { timeZone: 'America/Managua' })}</p>
                  {row.notes && <p className="mt-1 break-words text-[13px] text-cs-muted">{row.notes}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}

function Row({ label, value }) {
  return <div className="flex justify-between gap-4"><dt className="text-cs-muted">{label}</dt><dd className="text-right font-bold tabular-nums">{formatCurrency(value)}</dd></div>
}
