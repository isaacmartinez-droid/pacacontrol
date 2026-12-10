import { Banknote, CheckCircle2, LoaderCircle, Save, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { EmptyPanel, formatAdminDate } from './AdminUi'

const planLabels = { standard_monthly: 'Mensualidad', founder_monthly: 'Fundador' }
const statusLabels = { pending: 'Por revisar', approved: 'Aprobado', rejected: 'Rechazado' }

function money(cents) {
  return new Intl.NumberFormat('es-NI', { style: 'currency', currency: 'NIO', maximumFractionDigits: 0 }).format(cents / 100)
}
function paidOnLabel(value) {
  return value ? formatAdminDate(`${value}T18:00:00Z`).split(',')[0] : '—'
}

// Avisos de pago enviados por los clientes. Aprobar registra el pago en el
// libro y abre un nuevo mes; rechazar devuelve la cuenta a como estaba.
export function PaymentReportsPanel({ reports, onApprove, onReject }) {
  const pending = reports.filter((report) => report.status === 'pending')
  const reviewed = reports.filter((report) => report.status !== 'pending').slice(0, 8)
  return (
    <section className="rounded-2xl bg-white shadow-soft ring-1 ring-slate-100">
      <div className="border-b border-slate-100 p-5">
        <h2 className="text-lg font-extrabold text-slate-950">Avisos de pago {pending.length > 0 && <span className="ml-2 rounded-full bg-amber-100 px-2.5 py-0.5 text-sm text-amber-900">{pending.length} por revisar</span>}</h2>
        <p className="mt-1 text-sm font-medium text-slate-500">Revisa en tu banco que la transferencia llegó antes de aprobar.</p>
      </div>
      {pending.length ? <div className="divide-y divide-slate-100">{pending.map((report) => <PendingReport key={report.id} report={report} onApprove={onApprove} onReject={onReject} />)}</div>
        : <div className="p-5"><EmptyPanel title="Nada por revisar" description="Cuando un cliente avise una transferencia aparecerá aquí." /></div>}
      {reviewed.length > 0 && (
        <details className="border-t border-slate-100 p-5">
          <summary className="cursor-pointer text-sm font-extrabold text-slate-700">Últimos revisados</summary>
          <ul className="mt-3 divide-y divide-slate-100 text-sm">
            {reviewed.map((report) => (
              <li key={report.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="font-bold text-slate-900">{report.displayName} · {report.bankReference}</span>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold ${report.status === 'approved' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`}>{statusLabels[report.status]} · {formatAdminDate(report.reviewedAt)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

function PendingReport({ report, onApprove, onReject }) {
  const [mode, setMode] = useState('idle')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const busy = mode === 'approving' || mode === 'rejecting'

  async function run(kind) {
    setError('')
    setMode(kind === 'approve' ? 'approving' : 'rejecting')
    try {
      if (kind === 'approve') await onApprove(report.id)
      else await onReject(report.id, note)
    } catch (nextError) {
      setError(nextError?.message || 'No pudimos guardar la revisión.')
      setMode(kind === 'approve' ? 'idle' : 'reject')
    }
  }

  return (
    <article className="grid gap-3 p-4 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-extrabold text-slate-950">{report.displayName}</p>
          <p className="mt-0.5 text-xs font-semibold text-slate-500">{report.email} · {planLabels[report.planCode] || report.planCode}</p>
        </div>
        <p className="text-xl font-extrabold text-slate-950">{money(report.amountCents)}</p>
      </div>
      <dl className="grid gap-2 rounded-xl bg-slate-50 p-3 text-sm sm:grid-cols-3">
        <div><dt className="text-xs font-bold uppercase text-slate-500">Referencia</dt><dd className="font-extrabold text-slate-900">{report.bankReference}</dd></div>
        <div><dt className="text-xs font-bold uppercase text-slate-500">Transferido el</dt><dd className="font-bold text-slate-900">{paidOnLabel(report.paidOn)}</dd></div>
        <div><dt className="text-xs font-bold uppercase text-slate-500">Avisó</dt><dd className="font-bold text-slate-900">{formatAdminDate(report.createdAt)}</dd></div>
        {report.payerNote && <div className="sm:col-span-3"><dt className="text-xs font-bold uppercase text-slate-500">Nota del cliente</dt><dd className="font-medium text-slate-800">{report.payerNote}</dd></div>}
      </dl>
      {report.trustGranted && <p className="text-xs font-bold text-amber-800">La cuenta está abierta por confianza hasta {formatAdminDate(report.trustEndsAt)}. Si no se revisa, se suspende sola.</p>}
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-bold text-red-800">{error}</p>}
      {mode === 'reject' || mode === 'rejecting' ? (
        <div className="grid gap-2">
          <label className="text-xs font-extrabold uppercase tracking-wide text-slate-500">Motivo para el cliente
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} className="sale-input mt-2 normal-case" placeholder="Ej. no aparece en el banco; revisa el número" />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy || note.trim().length < 3} onClick={() => run('reject')} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-red-700 px-4 text-sm font-extrabold text-white disabled:opacity-50">
              {mode === 'rejecting' ? <LoaderCircle className="animate-spin" size={16} /> : <XCircle size={16} />}Rechazar aviso
            </button>
            <button type="button" disabled={busy} onClick={() => setMode('idle')} className="min-h-10 rounded-xl px-3 text-sm font-extrabold text-slate-600 hover:bg-slate-100">Cancelar</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => run('approve')} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-emerald-700 px-4 text-sm font-extrabold text-white disabled:opacity-60">
            {mode === 'approving' ? <LoaderCircle className="animate-spin" size={16} /> : <CheckCircle2 size={16} />}Llegó: aprobar
          </button>
          <button type="button" disabled={busy} onClick={() => setMode('reject')} className="inline-flex min-h-10 items-center gap-2 rounded-xl px-4 text-sm font-extrabold text-red-700 ring-1 ring-red-200 hover:bg-red-50">
            <XCircle size={16} />No llegó
          </button>
        </div>
      )}
    </article>
  )
}

const emptyDraft = { bankName: '', accountHolder: '', accountNumber: '', accountCurrency: 'NIO', instructions: '' }

// Datos de la cuenta donde los clientes transfieren. Se muestran en "Pagar".
export function PaymentSettingsPanel({ settings, onSave }) {
  const [draft, setDraft] = useState(settings || emptyDraft)
  const [state, setState] = useState('idle')
  const [error, setError] = useState('')
  useEffect(() => { setDraft(settings || emptyDraft) }, [settings])

  async function submit(event) {
    event.preventDefault()
    setState('saving'); setError('')
    try { await onSave(draft); setState('saved') } catch (nextError) { setError(nextError?.message || 'No pudimos guardar.'); setState('idle') }
  }
  const field = (key) => ({ value: draft[key], onChange: (e) => { setDraft({ ...draft, [key]: e.target.value }); setState('idle') } })

  return (
    <form onSubmit={submit} className="rounded-2xl bg-white p-5 shadow-soft ring-1 ring-slate-100">
      <div className="flex items-center gap-2"><Banknote size={20} className="text-brand-700" /><h2 className="text-lg font-extrabold text-slate-950">Datos para recibir transferencias</h2></div>
      <p className="mt-1 text-sm font-medium text-slate-500">{settings ? `Los clientes ven estos datos en "Pagar mensualidad". Actualizados ${formatAdminDate(settings.updatedAt)}.` : 'Mientras no los guardes, los clientes no pueden avisar pagos y se les pide escribir por WhatsApp.'}</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-extrabold uppercase tracking-wide text-slate-500">Banco<input required minLength={2} maxLength={60} {...field('bankName')} className="sale-input mt-2 normal-case" placeholder="Ej. BAC, Banpro, LAFISE" /></label>
        <label className="text-xs font-extrabold uppercase tracking-wide text-slate-500">A nombre de<input required minLength={2} maxLength={80} {...field('accountHolder')} className="sale-input mt-2 normal-case" /></label>
        <label className="text-xs font-extrabold uppercase tracking-wide text-slate-500">Número de cuenta<input required minLength={4} maxLength={40} {...field('accountNumber')} className="sale-input mt-2 normal-case" autoComplete="off" /></label>
        <label className="text-xs font-extrabold uppercase tracking-wide text-slate-500">Moneda de la cuenta<select {...field('accountCurrency')} className="sale-input mt-2 normal-case"><option value="NIO">Córdobas</option><option value="USD">Dólares</option></select></label>
        <label className="text-xs font-extrabold uppercase tracking-wide text-slate-500 sm:col-span-2">Indicaciones opcionales<input maxLength={300} {...field('instructions')} className="sale-input mt-2 normal-case" placeholder="Ej. pon el nombre de tu negocio en la descripción" /></label>
      </div>
      {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-800">{error}</p>}
      <button disabled={state === 'saving'} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-950 px-4 text-sm font-extrabold text-white disabled:opacity-60">
        {state === 'saving' ? <LoaderCircle className="animate-spin" size={17} /> : <Save size={17} />}{state === 'saved' ? 'Guardado' : 'Guardar datos'}
      </button>
    </form>
  )
}
