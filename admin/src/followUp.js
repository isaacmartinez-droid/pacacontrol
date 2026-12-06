// Embudo de seguimiento: quién recibió el enlace, quién activó, quién vende y
// a quién se le termina la prueba. Solo ordena datos que el portal ya carga.
import { MONTHLY_PRICE_LABEL } from '../../src/utils/support.js'

const DAY_MS = 24 * 60 * 60 * 1000

export const followUpStages = [
  { id: 'invited', title: 'Enlace enviado, sin activar', description: 'Recibieron la invitación pero todavía no crean su contraseña.' },
  { id: 'expired', title: 'Enlace vencido sin activar', description: 'Se les venció el enlace. Envíales uno nuevo.' },
  { id: 'noSales', title: 'Activó, sin ventas', description: 'Ya entraron pero no han registrado ninguna venta. Ofrece ayuda.' },
  { id: 'trialEnding', title: 'Prueba termina en 3 días o menos', description: 'Buen momento para confirmar si continúan y cómo pagar.' },
  { id: 'trialEnded', title: 'Prueba terminada', description: 'Su prueba ya venció. Confirma si quieren pagar o cerrar la cuenta.' },
]

function usernameOf(account) {
  return account.email ? account.email.split('@')[0].toLowerCase() : ''
}

function firstName(name) {
  return String(name ?? '').trim().split(/\s+/)[0] || ''
}

export function followUpMessage(stage, { name, date } = {}) {
  const hello = firstName(name) ? `Hola, ${firstName(name)}.` : 'Hola.'
  switch (stage) {
    case 'invited': return `${hello} ¿Pudiste activar tu cuenta de ControlShop? El enlace que te envié vence ${date}. Si tienes alguna duda, aquí estoy.`
    case 'expired': return `${hello} El enlace para activar tu cuenta de ControlShop se venció. ¿Te envío uno nuevo?`
    case 'noSales': return `${hello} Vi que ya activaste ControlShop. ¿Te ayudo a registrar tu primera compra y tu primera venta? Toma unos minutos.`
    case 'trialEnding': return `${hello} Tu prueba de ControlShop termina ${date}. Para seguir usándolo, el plan cuesta ${MONTHLY_PRICE_LABEL}. ¿Te paso cómo pagar?`
    case 'trialEnded': return `${hello} Tu prueba de ControlShop terminó. ¿Quieres continuar? El plan cuesta ${MONTHLY_PRICE_LABEL}.`
    default: return hello
  }
}

export function buildFollowUp(accounts, invitations, now = Date.now()) {
  const invitationByUser = new Map()
  for (const invitation of invitations) {
    const key = String(invitation.username ?? '').toLowerCase()
    // La invitación más reciente de cada usuario tiene los datos de contacto vigentes.
    const current = invitationByUser.get(key)
    if (!current || new Date(invitation.created_at) > new Date(current.created_at)) invitationByUser.set(key, invitation)
  }
  const activeUsernames = new Set(accounts.map(usernameOf))
  const groups = Object.fromEntries(followUpStages.map((stage) => [stage.id, []]))

  for (const [username, invitation] of invitationByUser) {
    if (activeUsernames.has(username)) continue
    const base = { key: invitation.invitation_id, name: invitation.owner_name, username, phone: invitation.contact_phone ?? '', sentAt: invitation.created_at, expiresAt: invitation.expires_at }
    if (invitation.status === 'pending') groups.invited.push(base)
    else if (invitation.status === 'expired') groups.expired.push(base)
  }

  for (const account of accounts) {
    if (account.accessStatus === 'closed') continue
    const username = usernameOf(account)
    const invitation = invitationByUser.get(username)
    const base = { key: account.userId, accountId: account.userId, name: invitation?.owner_name || account.displayName, business: account.displayName, username, phone: invitation?.contact_phone ?? '', trialEndsAt: account.trialEndsAt, createdAt: account.createdAt }
    const trialLeft = account.trialEndsAt ? new Date(account.trialEndsAt).getTime() - now : null
    if (account.servicePlan === 'pilot_free' && trialLeft !== null && trialLeft < 0) groups.trialEnded.push(base)
    else if (account.servicePlan === 'pilot_free' && trialLeft !== null && trialLeft <= 3 * DAY_MS) groups.trialEnding.push(base)
    else if (account.accessStatus === 'active' && account.salesCount === 0) groups.noSales.push(base)
  }

  const byDate = (field, direction = 1) => (a, b) => direction * (new Date(a[field] ?? 0) - new Date(b[field] ?? 0))
  groups.invited.sort(byDate('expiresAt'))
  groups.expired.sort(byDate('expiresAt', -1))
  groups.noSales.sort(byDate('createdAt'))
  groups.trialEnding.sort(byDate('trialEndsAt'))
  groups.trialEnded.sort(byDate('trialEndsAt', -1))
  return groups
}
