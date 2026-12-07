import { CircleAlert, MessageCircle, RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { getSupabaseClient } from '../../../src/lib/supabaseClient'
import { normalizeWhatsappNumber, whatsappUrl } from '../../../src/utils/support'
import { friendlyErrorMessage } from '../../../src/utils/errorMessages'
import { useAdminData } from '../AdminDataContext'
import { buildFollowUp, followUpMessage, followUpStages } from '../followUp'
import { EmptyPanel, LoadingPanel, PageHeading, formatAdminDate } from '../components/AdminUi'

function AdminFollowUpPage() {
  const { customerAccounts, isLoading } = useAdminData()
  const [invitations, setInvitations] = useState([])
  const [invitationsLoading, setInvitationsLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    getSupabaseClient().rpc('admin_list_account_invitations').then(({ data, error: nextError }) => {
      if (cancelled) return
      if (nextError) setError(friendlyErrorMessage(nextError, 'No pudimos cargar las invitaciones.'))
      else setInvitations(data ?? [])
      setInvitationsLoading(false)
    })
    return () => { cancelled = true }
  }, [])

  const groups = useMemo(() => buildFollowUp(customerAccounts, invitations), [customerAccounts, invitations])
  const total = followUpStages.reduce((sum, stage) => sum + groups[stage.id].length, 0)

  if (isLoading || invitationsLoading) return <LoadingPanel label="Armando el seguimiento…" />

  return (
    <div className="space-y-6">
      <PageHeading eyebrow="Ventas" title="Seguimiento" description="Personas a las que conviene escribir hoy: desde que reciben el enlace hasta que termina su prueba." />
      {error && <p role="alert" className="flex gap-2 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700"><CircleAlert className="shrink-0" size={18} />{error}</p>}

      <nav aria-label="Resumen del embudo" className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {followUpStages.map((stage) => (
          <a key={stage.id} href={`#${stage.id}`} className="rounded-2xl bg-white p-4 shadow-soft ring-1 ring-slate-100 hover:ring-brand-200">
            <span className="block text-2xl font-extrabold tabular-nums text-slate-950">{groups[stage.id].length}</span>
            <span className="mt-1 block text-xs font-bold leading-5 text-slate-600">{stage.title}</span>
          </a>
        ))}
      </nav>

      {total === 0 && <EmptyPanel title="Nadie pendiente de seguimiento" description="Cuando envíes invitaciones o se acerque el fin de una prueba, aparecerán aquí." />}

      {followUpStages.filter((stage) => groups[stage.id].length > 0).map((stage) => (
        <section key={stage.id} id={stage.id} aria-labelledby={`${stage.id}-title`} className="scroll-mt-24 rounded-2xl bg-white p-5 shadow-soft ring-1 ring-slate-100 sm:p-6">
          <h2 id={`${stage.id}-title`} className="text-lg font-extrabold text-slate-950">{stage.title} <span className="text-slate-400">· {groups[stage.id].length}</span></h2>
          <p className="mt-1 text-sm font-medium text-slate-500">{stage.description}</p>
          <ul className="mt-4 divide-y divide-slate-100">
            {groups[stage.id].map((person) => <FollowUpRow key={person.key} stage={stage.id} person={person} />)}
          </ul>
        </section>
      ))}
    </div>
  )
}

function FollowUpRow({ stage, person }) {
  const date = stage === 'invited' ? person.expiresAt : stage.startsWith('trial') ? person.trialEndsAt : null
  const detail = {
    invited: `Enviado ${formatAdminDate(person.sentAt)} · vence ${formatAdminDate(person.expiresAt)}`,
    expired: `Venció ${formatAdminDate(person.expiresAt)}`,
    noSales: `Activó ${formatAdminDate(person.createdAt)}`,
    trialEnding: `Prueba termina ${formatAdminDate(person.trialEndsAt)}`,
    trialEnded: `Prueba terminó ${formatAdminDate(person.trialEndsAt)}`,
  }[stage]
  const hasPhone = Boolean(normalizeWhatsappNumber(person.phone))
  const message = followUpMessage(stage, { name: person.name, date: date ? formatAdminDate(date) : '' })
  const recreateUrl = `/cuentas/nueva?${new URLSearchParams({ nombre: person.name ?? '', usuario: person.username ?? '', telefono: person.phone ?? '' })}`

  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="font-extrabold text-slate-950">{person.name || person.business || person.username}</p>
        <p className="mt-1 text-xs font-semibold text-slate-500">{person.username}{person.business && person.business !== person.name ? ` · ${person.business}` : ''} · {detail}</p>
        {!hasPhone && <p className="mt-1 text-xs font-bold text-amber-800">Sin WhatsApp registrado</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {hasPhone && <a href={whatsappUrl(message, person.phone)} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-700 px-4 text-sm font-extrabold text-white hover:bg-emerald-800"><MessageCircle size={17} />Escribir</a>}
        {stage === 'expired' && <Link to={recreateUrl} className="inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-sm font-extrabold text-brand-800 ring-1 ring-brand-100 hover:bg-brand-50"><RotateCcw size={17} />Nueva invitación</Link>}
        {person.accountId && <Link to={`/cuentas/${person.accountId}`} className="inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-extrabold text-brand-700 hover:bg-brand-50">Ver expediente</Link>}
      </div>
    </li>
  )
}

export default AdminFollowUpPage
