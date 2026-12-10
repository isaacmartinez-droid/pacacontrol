import { CircleAlert, CircleCheck, Clock3, Copy, LoaderCircle, MessageCircle, Send } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import {
  blockedMessages, fetchPaymentStatus, managuaToday, paymentHeadline, planNames,
  submitPaymentReport, validatePaymentReport,
} from '../../lib/payments'
import { formatCurrency } from '../../utils/currency'
import { friendlyErrorMessage } from '../../utils/errorMessages'
import { whatsappUrl } from '../../utils/support'

const longDate = new Intl.DateTimeFormat('es-NI', { dateStyle: 'long', timeZone: 'America/Managua' })
function formatDate(value) {
  if (!value) return ''
  // Las fechas sin hora (AAAA-MM-DD) se leen al mediodía para no cambiar de día.
  return longDate.format(new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T18:00:00Z` : value))
}

// Pago de la mensualidad: datos para transferir y aviso del comprobante.
// Se usa en /pagar y en la pantalla de cuenta pausada.
function PaymentPanel({ onReported }) {
  const [status, setStatus] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [form, setForm] = useState({ reference: '', paidOn: managuaToday(), note: '' })
  const [formError, setFormError] = useState('')
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(null)

  const load = useCallback(async () => {
    try {
      if (!supabase) throw new Error('No hay conexión con el servidor.')
      setStatus(await fetchPaymentStatus(supabase))
      setLoadError('')
    } catch (error) {
      setLoadError(friendlyErrorMessage(error, 'No pudimos cargar los datos de pago.'))
    }
  }, [])

  useEffect(() => { load() }, [load])

  async function submit(event) {
    event.preventDefault()
    const problem = validatePaymentReport(form)
    if (problem) { setFormError(problem); return }
    setSending(true)
    setFormError('')
    try {
      const result = await submitPaymentReport(supabase, form)
      setSent(result)
      await load()
      onReported?.(result)
    } catch (error) {
      setFormError(friendlyErrorMessage(error, 'No pudimos enviar el aviso. Intenta de nuevo.'))
    } finally {
      setSending(false)
    }
  }

  if (loadError) {
    return (
      <section className="rounded-3xl bg-cs-surface p-5 shadow-cs-card">
        <p role="alert" className="flex gap-2 text-sm font-semibold text-cs-danger"><CircleAlert aria-hidden="true" className="shrink-0" size={18} />{loadError}</p>
        <button type="button" onClick={load} className="mt-3 min-h-11 rounded-2xl px-4 text-[15px] font-bold text-cs-accent ring-1 ring-cs-line">Reintentar</button>
      </section>
    )
  }
  if (!status) {
    return <section role="status" className="rounded-3xl bg-cs-surface p-5 text-[15px] font-semibold text-cs-muted shadow-cs-card">Cargando datos de pago…</section>
  }

  const report = status.lastReport
  const amount = formatCurrency(status.amountCents / 100)
  const help = whatsappUrl(`Hola, quiero pagar mi mensualidad de ControlShop (${amount}).`)

  return (
    <section aria-labelledby="payment-title" className="space-y-4">
      <div className="rounded-3xl bg-cs-surface p-5 shadow-cs-card">
        <p className="text-[13px] font-bold uppercase tracking-wide text-cs-muted">{planNames[status.planCode] || 'Mensualidad'}</p>
        <h2 id="payment-title" className="mt-1 text-xl font-extrabold text-cs-ink">{paymentHeadline(status)}</h2>
        {status.amountCents > 0 && (
          <p className="mt-3 text-3xl font-extrabold tabular-nums text-cs-ink">{amount}<span className="ml-1 text-[15px] font-semibold text-cs-muted">al mes</span></p>
        )}
        <DueLine status={status} />
      </div>

      {sent && (
        <p role="status" className="flex gap-2 rounded-2xl bg-cs-success-soft p-4 text-[15px] font-semibold leading-6 text-cs-success">
          <CircleCheck aria-hidden="true" className="mt-0.5 shrink-0" size={19} />
          {sent.trustGranted
            ? `Recibimos tu aviso. Puedes seguir usando ControlShop hasta el ${formatDate(sent.trustEndsAt)} mientras confirmamos el pago.`
            : 'Recibimos tu aviso. Te confirmamos en cuanto revisemos la transferencia.'}
        </p>
      )}

      {report?.status === 'pending' && !sent && (
        <p role="status" className="flex gap-2 rounded-2xl bg-cs-accent-soft p-4 text-[15px] font-semibold leading-6 text-cs-on-accent-soft">
          <Clock3 aria-hidden="true" className="mt-0.5 shrink-0" size={19} />
          <span>Avisaste el pago con la referencia <strong>{report.bankReference}</strong> el {formatDate(report.createdAt)}. Lo estamos revisando.{report.trustEndsAt ? ` Tu cuenta sigue abierta hasta el ${formatDate(report.trustEndsAt)}.` : ''}</span>
        </p>
      )}

      {report?.status === 'rejected' && status.canReport && (
        <p role="alert" className="flex gap-2 rounded-2xl bg-cs-danger-soft p-4 text-[15px] font-semibold leading-6 text-cs-danger">
          <CircleAlert aria-hidden="true" className="mt-0.5 shrink-0" size={19} />
          <span>No pudimos confirmar tu aviso anterior (referencia {report.bankReference}): {report.reviewNote}</span>
        </p>
      )}

      {!status.canReport && status.blockedReason !== 'pending' && blockedMessages[status.blockedReason] && (
        <div className="rounded-3xl bg-cs-surface p-5 shadow-cs-card">
          <p className="text-[15px] font-semibold leading-6 text-cs-ink">{blockedMessages[status.blockedReason]}</p>
          <WhatsappButton href={help} />
        </div>
      )}

      {status.canReport && status.bank && (
        <>
          <div className="rounded-3xl bg-cs-surface p-5 shadow-cs-card">
            <h3 className="text-[17px] font-bold text-cs-ink">1. Transfiere {amount}</h3>
            <dl className="mt-3 divide-y divide-cs-line rounded-2xl bg-cs-sunken">
              <BankRow label="Banco" value={status.bank.bankName} />
              <BankRow label="A nombre de" value={status.bank.accountHolder} />
              <BankRow label={`Cuenta en ${status.bank.accountCurrency === 'USD' ? 'dólares' : 'córdobas'}`} value={status.bank.accountNumber} copy />
            </dl>
            {status.bank.accountCurrency === 'USD' && <p className="mt-2 text-[13px] leading-5 text-cs-muted">La cuenta es en dólares: transfiere el equivalente a {amount} al cambio del día.</p>}
            {status.bank.instructions && <p className="mt-3 text-[14px] leading-6 text-cs-muted">{status.bank.instructions}</p>}
          </div>

          <form onSubmit={submit} noValidate className="rounded-3xl bg-cs-surface p-5 shadow-cs-card">
            <h3 className="text-[17px] font-bold text-cs-ink">2. Avísanos que ya pagaste</h3>
            <p className="mt-1 text-[13px] leading-5 text-cs-muted">
              {status.billingStatus === 'suspended' || status.billingStatus === 'grace'
                ? 'Al avisar, tu cuenta queda abierta 3 días mientras confirmamos la transferencia.'
                : 'Tu nuevo mes empieza cuando termine el actual; no pierdes días por pagar antes.'}
            </p>
            <label className="mt-4 block text-[14px] font-bold text-cs-ink" htmlFor="pay-reference">Número de comprobante o referencia</label>
            <input id="pay-reference" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} maxLength={60} autoComplete="off" inputMode="text" className="sale-input mt-2" placeholder="Aparece en el comprobante del banco" />
            <label className="mt-4 block text-[14px] font-bold text-cs-ink" htmlFor="pay-date">Fecha de la transferencia</label>
            <input id="pay-date" type="date" value={form.paidOn} max={managuaToday()} onChange={(e) => setForm({ ...form, paidOn: e.target.value })} className="sale-input mt-2" />
            <label className="mt-4 block text-[14px] font-bold text-cs-ink" htmlFor="pay-note">Nota <span className="font-medium text-cs-muted">(opcional)</span></label>
            <input id="pay-note" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} maxLength={200} className="sale-input mt-2" placeholder="Ej. la hizo mi hermana desde su cuenta" />
            {formError && <p role="alert" className="mt-3 flex gap-2 rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger"><CircleAlert aria-hidden="true" className="shrink-0" size={18} />{formError}</p>}
            <button type="submit" disabled={sending} className="mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-60 sm:w-auto">
              {sending ? <LoaderCircle aria-hidden="true" className="animate-spin" size={18} /> : <Send aria-hidden="true" size={18} />}
              {sending ? 'Enviando…' : 'Avisar mi pago'}
            </button>
          </form>
          <p className="px-1 text-[13px] leading-5 text-cs-muted">¿Dudas con el pago? <a href={help} target="_blank" rel="noreferrer" className="font-bold text-cs-accent underline-offset-4 hover:underline">Escríbenos por WhatsApp</a>.</p>
        </>
      )}
    </section>
  )
}

function DueLine({ status }) {
  const { billingStatus, dueAt, graceEndsAt } = status
  if (status.lastReport?.status === 'pending') return null
  let text = ''
  if (billingStatus === 'trial' && dueAt) text = `Tu prueba termina el ${formatDate(dueAt)}.`
  else if (billingStatus === 'active' && dueAt) text = `Tu mes pagado vence el ${formatDate(dueAt)}.`
  else if (billingStatus === 'grace' && graceEndsAt) text = `Fecha límite para pagar: ${formatDate(graceEndsAt)}.`
  else if (billingStatus === 'suspended') text = 'Tus datos siguen guardados. Al pagar vuelves a usar todo como antes.'
  return text ? <p className="mt-2 text-[14px] font-semibold leading-6 text-cs-muted">{text}</p> : null
}

function BankRow({ label, value, copy = false }) {
  const [copied, setCopied] = useState(false)
  async function copyValue() {
    try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* sin permiso */ }
  }
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <dt className="text-[12px] font-bold uppercase tracking-wide text-cs-muted">{label}</dt>
        <dd className="mt-0.5 break-words text-[16px] font-extrabold text-cs-ink tabular-nums">{value}</dd>
      </div>
      {copy && (
        <button type="button" onClick={copyValue} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl px-3 text-[14px] font-bold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft">
          <Copy aria-hidden="true" size={16} />{copied ? 'Copiado' : 'Copiar'}
        </button>
      )}
    </div>
  )
}

function WhatsappButton({ href }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="mt-4 inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover">
      <MessageCircle aria-hidden="true" size={18} />Escribir por WhatsApp
    </a>
  )
}

export default PaymentPanel
