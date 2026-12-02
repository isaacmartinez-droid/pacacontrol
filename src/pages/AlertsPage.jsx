import { useEffect, useState } from 'react'
import { Bell, CheckCheck, Settings2 } from 'lucide-react'
import PageHeader from '../components/common/PageHeader'
import EmptyState from '../components/common/EmptyState'
import AlertItem from '../components/common/AlertItem'
import DevicePushSettings from '../components/common/DevicePushSettings'
import { useAlerts } from '../context/AlertsContext'
import { usePacaData } from '../context/PacaDataContext'
import { getBusinessTerms } from '../utils/businessProfile'

export default function AlertsPage() {
  const { data } = usePacaData()
  const terms = getBusinessTerms(data.businessProfile)
  const { notifications, unreadCount, settings, saveSettings, markAsRead, markAllAsRead, isLoading, error, storageError, lastUpdatedAt } = useAlerts()
  const [onlyUnread, setOnlyUnread] = useState(false)
  const [draft, setDraft] = useState(settings)
  const [message, setMessage] = useState('')
  useEffect(() => { setDraft(settings) }, [settings])
  const visibleAlerts = notifications.filter((item) => !onlyUnread || !item.read)

  function change(field, value) {
    setDraft((current) => ({ ...current, [field]: value }))
    setMessage('')
  }

  async function handleSave(event) {
    event.preventDefault()
    const stockLimit = Number(draft.stockLimit)
    const deliveryHours = Number(draft.deliveryHours)
    const damagePercent = Number(draft.damagePercent)
    if (!Number.isInteger(stockLimit) || stockLimit < 0 || stockLimit > 10000
      || !Number.isInteger(deliveryHours) || deliveryHours < 1 || deliveryHours > 720
      || !Number.isInteger(damagePercent) || damagePercent < 1 || damagePercent > 100) {
      setMessage('Revisa los límites: inventario de 0 a 10000, horas de 1 a 720 y daños de 1 a 100 %. Usa números enteros.')
      return
    }
    const result = await saveSettings({ ...draft, stockLimit, deliveryHours, damagePercent })
    setMessage(result?.error || 'Reglas actualizadas. Las alertas ya usan tus nuevos límites.')
  }

  const isError = message.startsWith('Revisa')

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Alertas" backTo="/mas" />
      <div className="page-content grid items-start gap-4 pb-5 pt-3 md:pb-8 lg:grid-cols-[minmax(0,1.3fr)_minmax(20rem,0.7fr)] lg:gap-6">
        <section aria-labelledby="alerts-title" className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="alerts-title" className="text-[17px] font-bold">{notifications.length} {notifications.length === 1 ? 'alerta activa' : 'alertas activas'}</h2>
              <p className="text-[13px] text-cs-muted">{unreadCount} sin leer. Leer una alerta no resuelve el problema.</p>
            </div>
            {unreadCount > 0 && <button type="button" onClick={markAllAsRead} className="summary-card inline-flex min-h-11 items-center gap-2 rounded-2xl bg-cs-surface px-4 text-[13px] font-bold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft"><CheckCheck aria-hidden="true" size={16} />Marcar todas leídas</button>}
          </div>
          <div role="group" aria-label="Filtrar alertas" className="flex gap-2">
            {[{ label: 'Todas', unread: false, count: notifications.length }, { label: 'Sin leer', unread: true, count: unreadCount }].map((filter) => {
              const isActive = onlyUnread === filter.unread
              return <button key={filter.label} type="button" aria-pressed={isActive} onClick={() => setOnlyUnread(filter.unread)} className={`summary-card inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-bold transition ${isActive ? 'bg-cs-ink text-white' : 'bg-cs-surface text-cs-ink ring-1 ring-cs-line hover:ring-cs-line-strong'}`}>{filter.label}<span className={`rounded-full px-1.5 text-xs tabular-nums ${isActive ? 'bg-white/20' : 'bg-cs-sunken text-cs-muted'}`}>{filter.count}</span></button>
            })}
          </div>
          {error && <p role="status" className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">No pudimos actualizar los datos. Las alertas pueden estar desactualizadas; reintentaremos al recuperar la conexión.</p>}
          {isLoading ? <p role="status" className="rounded-3xl bg-cs-surface p-5 text-[15px] text-cs-muted shadow-cs-card">Revisando inventario, pedidos y {terms.purchasePluralLower}…</p> : visibleAlerts.length > 0 ? (
            <ul className="divide-y divide-cs-line overflow-hidden rounded-3xl bg-cs-surface shadow-cs-card">
              {visibleAlerts.map((notification) => <li key={notification.id}><AlertItem notification={notification} onOpen={() => markAsRead(notification.id)} /></li>)}
            </ul>
          ) : !error && <EmptyState icon={Bell} title={onlyUnread ? 'No hay alertas sin leer' : 'No hay alertas activas'} description={onlyUnread ? 'Las que siguen pendientes están en “Todas”.' : 'Nada necesita atención según tus límites.'} />}
          <p className="text-xs leading-5 text-cs-muted">Se revisan cada minuto mientras la app está abierta y al volver a ella. Un aviso desaparece cuando deja de cumplirse la regla.{lastUpdatedAt ? ` Última revisión: ${new Date(lastUpdatedAt).toLocaleString('es-NI', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Managua' }).replace(/\.$/, '')}.` : ''}</p>
          <DevicePushSettings />
        </section>

        <form onSubmit={handleSave} className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5 lg:sticky lg:top-6">
          <h2 className="flex items-center gap-2 text-[17px] font-bold"><Settings2 aria-hidden="true" size={19} />Límites de las alertas</h2>
          <p className="mt-1 text-[13px] leading-5 text-cs-muted">Decide qué necesita tu atención. Se guardan para tu cuenta en este navegador.</p>
          <div className="mt-3 divide-y divide-cs-line">
            <Rule label="Inventario bajo" enabled={draft.stockEnabled} onToggle={(value) => change('stockEnabled', value)} description={`Avisa al llegar al límite o por debajo. Solo categorías que ya recibieron ${terms.inventoryUnitPluralLower}.`}>
              <Limit label={`${terms.inventoryUnitPlural} disponibles`} id="alert-stock" value={draft.stockLimit} min={0} max={10000} onChange={(value) => change('stockLimit', value)} />
            </Rule>
            <Rule label="Revisar entregas" enabled={draft.deliveryEnabled} onToggle={(value) => change('deliveryEnabled', value)} description="Envíos a clientes ya pagados que siguen “por preparar” después de estas horas desde su registro. No incluye retiros en tienda.">
              <Limit label="Horas desde el registro" id="alert-delivery" value={draft.deliveryHours} min={1} max={720} onChange={(value) => change('deliveryHours', value)} />
            </Rule>
            <Rule label="Cobros pendientes" enabled={draft.debtEnabled} onToggle={(value) => change('debtEnabled', value)} description="Avisa a las 24 horas sin completar el pago y repite cada 5 horas mientras quede saldo." />
            <Rule label={`Daños por ${terms.purchaseSingularLower}`} enabled={draft.damageEnabled} onToggle={(value) => change('damageEnabled', value)} description={`Avisa cuando lo dañado llega a este porcentaje de lo recibido en una ${terms.purchaseSingularLower}.`}>
              <Limit label="Porcentaje de daños" id="alert-damage" value={draft.damagePercent} min={1} max={100} onChange={(value) => change('damagePercent', value)} />
            </Rule>
          </div>
          <button type="submit" className="auth-primary mt-3 inline-flex min-h-12 w-full items-center justify-center rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover">Guardar límites</button>
          {message && <p role="status" className={`mt-3 rounded-2xl p-3 text-sm font-semibold ${isError ? 'bg-cs-danger-soft text-cs-danger' : 'bg-cs-success-soft text-cs-success'}`}>{message}</p>}
          {storageError && <p role="alert" className="mt-3 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">{storageError}</p>}
        </form>
      </div>
    </div>
  )
}

function Rule({ label, enabled, onToggle, description, children }) {
  return (
    <fieldset className="py-3">
      <legend className="sr-only">{label}</legend>
      <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-[15px] font-bold">
        {label}
        <input type="checkbox" checked={enabled} onChange={(event) => onToggle(event.target.checked)} className="peer sr-only" />
        <span aria-hidden="true" className="relative h-7 w-12 shrink-0 rounded-full bg-cs-line-strong transition peer-checked:bg-cs-accent peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-cs-focus after:absolute after:left-1 after:top-1 after:size-5 after:rounded-full after:bg-white after:transition peer-checked:after:translate-x-5" />
      </label>
      <p className="text-[13px] leading-5 text-cs-muted">{description}</p>
      {enabled && children && <div className="mt-2">{children}</div>}
    </fieldset>
  )
}

function Limit({ label, id, value, min, max, onChange }) {
  return <div><label htmlFor={id} className="mb-1.5 block text-[13px] font-semibold text-cs-muted">{label}</label><input id={id} type="number" inputMode="numeric" required min={min} max={max} step="1" value={value} onChange={(event) => onChange(event.target.value)} className="auth-input" /></div>
}
