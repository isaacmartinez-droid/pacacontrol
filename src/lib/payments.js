// Pago de la mensualidad por transferencia con aviso.
// La base decide montos, plazos y quién puede avisar; aquí solo se prepara
// lo que ve el cliente.

export function managuaToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Managua' }).format(now)
}

export function mapPaymentStatus(raw) {
  const data = raw ?? {}
  const bank = data.bank ?? null
  const report = data.last_report ?? null
  return {
    planCode: data.plan_code || '',
    amountCents: Number(data.amount_cents || 0),
    billingStatus: data.billing_status || '',
    accessStatus: data.access_status || '',
    dueAt: data.due_at || null,
    graceEndsAt: data.grace_ends_at || null,
    canReport: Boolean(data.can_report),
    blockedReason: data.blocked_reason || '',
    bank: bank && {
      bankName: bank.bank_name,
      accountHolder: bank.account_holder,
      accountNumber: bank.account_number,
      accountCurrency: bank.account_currency || 'NIO',
      instructions: bank.instructions || '',
    },
    lastReport: report && {
      id: report.id,
      status: report.status,
      bankReference: report.bank_reference,
      paidOn: report.paid_on,
      amountCents: Number(report.amount_cents || 0),
      trustEndsAt: report.trust_ends_at || null,
      reviewNote: report.review_note || '',
      createdAt: report.created_at,
      reviewedAt: report.reviewed_at || null,
    },
  }
}

// Devuelve el primer problema del formulario, o '' si está bien.
export function validatePaymentReport({ reference, paidOn }, today = managuaToday()) {
  const ref = String(reference ?? '').trim()
  if (ref.length < 3) return 'Escribe el número de comprobante o referencia (al menos 3 caracteres).'
  if (ref.length > 60) return 'La referencia es muy larga (máximo 60 caracteres).'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(paidOn ?? ''))) return 'Elige la fecha en que hiciste la transferencia.'
  if (paidOn > today) return 'La fecha no puede ser futura.'
  const oldest = new Date(`${today}T12:00:00Z`)
  oldest.setUTCDate(oldest.getUTCDate() - 60)
  if (paidOn < oldest.toISOString().slice(0, 10)) return 'La transferencia tiene más de 60 días. Escríbenos por WhatsApp.'
  return ''
}

export const planNames = {
  standard_monthly: 'Plan mensual',
  founder_monthly: 'Plan fundador',
}

// Texto principal según la situación de la cuenta.
export function paymentHeadline(status, now = Date.now()) {
  if (status.lastReport?.status === 'pending') return 'Estamos revisando tu pago'
  if (status.billingStatus === 'suspended' || status.accessStatus === 'suspended') return 'Paga para volver a usar tu cuenta'
  if (status.billingStatus === 'grace') return 'Tu pago está vencido'
  if (status.billingStatus === 'trial') return 'Sigue después de tu prueba'
  if (status.dueAt && new Date(status.dueAt).getTime() > now) return 'Paga tu próximo mes'
  return 'Pagar mensualidad'
}

export const blockedMessages = {
  demo: 'Esta cuenta de demostración no paga mensualidad.',
  closed: 'La cuenta está cerrada. Escríbenos por WhatsApp para reactivarla.',
  suspended_by_admin: 'Tu cuenta está pausada por otro motivo. Escríbenos por WhatsApp.',
  no_bank_details: 'Todavía no tenemos listos los datos para transferir. Escríbenos por WhatsApp y te los pasamos.',
  not_billable: 'Esta cuenta no tiene mensualidad.',
}

export async function fetchPaymentStatus(client) {
  const { data, error } = await client.rpc('get_my_payment_status')
  if (error) throw error
  return mapPaymentStatus(data)
}

export async function submitPaymentReport(client, { reference, paidOn, note }) {
  const { data, error } = await client.rpc('submit_payment_report', {
    p_bank_reference: String(reference).trim(),
    p_paid_on: paidOn,
    p_payer_note: note?.trim() || null,
  })
  if (error) throw error
  return { reportId: data?.report_id, trustGranted: Boolean(data?.trust_granted), trustEndsAt: data?.trust_ends_at || null }
}
