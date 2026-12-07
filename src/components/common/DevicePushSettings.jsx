import { useEffect, useState } from 'react'
import { BellRing, ChevronDown, Smartphone } from 'lucide-react'

import { useAuth } from '../../context/AuthContext'
import { useAlerts } from '../../context/AlertsContext'
import { getSupabaseClient } from '../../lib/supabaseClient'
import { disableDevicePush, enableDevicePush, getDevicePushErrorMessage, pushAvailability, readPushBinding, testLocalDeviceNotification } from '../../lib/devicePush'
import { friendlyErrorMessage } from '../../utils/errorMessages'

export default function DevicePushSettings() {
  const { user } = useAuth()
  const userId = user?.id
  const { settings } = useAlerts()
  const [availability, setAvailability] = useState({ supported: false, reason: '' })
  const [config, setConfig] = useState(null)
  const [subscriptionId, setSubscriptionId] = useState('')
  const [permission, setPermission] = useState('default')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [configError, setConfigError] = useState('')
  const [inspection, setInspection] = useState(0)

  useEffect(() => {
    if (!userId) return undefined
    let cancelled = false
    const available = pushAvailability()
    setAvailability(available)
    if (!available.supported) return undefined
    setPermission(Notification.permission)
    setConfigError('')
    setSubscriptionId('')
    async function inspect() {
      try {
        const response = await fetch('/api/push-config', { cache: 'no-store' })
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error('API no disponible')
        const result = await response.json()
        if (cancelled) return
        setConfig(response.ok ? result : { configured: false })
        const binding = readPushBinding()
        const registration = await navigator.serviceWorker.getRegistration('/')
        const subscription = await registration?.pushManager.getSubscription()
        if (binding?.ownerId === userId && subscription?.endpoint === binding.endpoint && Notification.permission === 'granted') {
          const { data, error } = await getSupabaseClient().from('push_subscriptions').select('id').eq('id', binding.subscriptionId).eq('owner_id', userId).maybeSingle()
          if (!cancelled && !error && data) setSubscriptionId(data.id)
        }
      } catch { if (!cancelled) {
        setConfig({ configured: false })
        setConfigError('No se pudo comprobar la API de avisos. El servidor local de Vite no ejecuta estas funciones; en el sitio publicado deben estar disponibles /api/push-config y /api/push-test.')
      } }
    }
    inspect()
    return () => { cancelled = true }
  }, [userId, inspection])

  async function testLocal() {
    setBusy(true)
    setMessage('')
    try {
      await testLocalDeviceNotification()
      setMessage('Prueba local solicitada. Si no aparece en pantalla, revisa permisos del navegador, banners del sistema y No molestar. Esta prueba no comprueba el envío con la app cerrada.')
    } catch (error) { setMessage(getDevicePushErrorMessage(error)) }
    finally { setBusy(false) }
  }

  async function enable() {
    setBusy(true)
    setMessage('')
    try {
      const id = await enableDevicePush(getSupabaseClient(), userId, config.publicKey, settings)
      setSubscriptionId(id)
      setPermission(Notification.permission)
      setMessage('Este dispositivo quedó activado. Puedes enviar una prueba.')
    } catch (error) { setMessage(getDevicePushErrorMessage(error)); setPermission(Notification.permission) }
    finally { setBusy(false) }
  }

  async function disable() {
    setBusy(true)
    try {
      await disableDevicePush(getSupabaseClient())
      setSubscriptionId('')
      setMessage('Avisos desactivados en este dispositivo.')
    } catch { setMessage('No se pudieron desactivar los avisos. Puedes revocar el permiso desde el navegador.') }
    finally { setBusy(false) }
  }

  async function testPush() {
    setBusy(true)
    try {
      const { data: { session } } = await getSupabaseClient().auth.getSession()
      const response = await fetch('/api/push-test', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token ?? ''}` },
        body: JSON.stringify({ subscriptionId }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      setMessage('Prueba enviada desde el servidor. Si no aparece, revisa los permisos y el modo No molestar del dispositivo.')
    } catch (error) { setMessage(friendlyErrorMessage(error, 'No se pudo enviar la prueba.')) }
    finally { setBusy(false) }
  }

  const secondary = 'summary-card inline-flex min-h-11 items-center rounded-2xl px-4 text-sm font-bold text-cs-accent ring-1 ring-cs-line hover:bg-cs-accent-soft disabled:opacity-50'
  const primary = 'auth-primary inline-flex min-h-11 items-center gap-2 rounded-2xl bg-cs-accent px-4 text-sm font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-60'
  const warning = 'rounded-2xl bg-amber-50 p-3 text-[13px] leading-5 text-amber-900'

  return (
    <section aria-labelledby="device-push-title" className="rounded-3xl bg-cs-surface p-4 shadow-cs-card sm:p-5">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-cs-accent-soft text-cs-on-accent-soft"><Smartphone aria-hidden="true" size={20} /></span>
        <div className="min-w-0">
          <h2 id="device-push-title" className="text-[17px] font-bold">Avisos en este dispositivo</h2>
          <p className="mt-0.5 text-[13px] leading-5 text-cs-muted">Notificaciones del teléfono o la computadora, incluso con la app cerrada. Se activan en cada dispositivo por separado. Dentro de la app los avisos salen en la campana sin pedir permiso.</p>
        </div>
      </div>
      {!availability.supported ? <p className="mt-3 rounded-2xl bg-cs-sunken p-3 text-[13px] leading-5 text-cs-muted">{availability.reason || 'Comprobando compatibilidad…'}</p> : (
        <>
          <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold">
            <span className={`rounded-full px-2.5 py-1 ${permission === 'granted' ? 'bg-cs-success-soft text-cs-success' : permission === 'denied' ? 'bg-cs-danger-soft text-cs-danger' : 'bg-cs-sunken text-cs-muted'}`}>Permiso: {permission === 'granted' ? 'permitido' : permission === 'denied' ? 'bloqueado' : 'sin solicitar'}</span>
            <span className={`rounded-full px-2.5 py-1 ${subscriptionId ? 'bg-cs-success-soft text-cs-success' : 'bg-cs-sunken text-cs-muted'}`}>Dispositivo registrado: {subscriptionId ? 'sí' : 'no'}</span>
          </div>
          {config === null && <p role="status" className="mt-3 text-[13px] text-cs-muted">Comprobando el servicio de avisos…</p>}
          {config && !config.configured && <p role="status" className={`mt-3 ${warning}`}>Los avisos fuera de la aplicación todavía no están habilitados para este negocio. Las alertas de la campana siguen disponibles.</p>}
          {permission === 'denied' && <p className={`mt-3 ${warning}`}>El permiso está bloqueado. Permite las notificaciones en la configuración de este sitio y vuelve a abrir esta pantalla.</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {subscriptionId ? (
              <>
                <button type="button" disabled={busy || !config?.configured} onClick={testPush} className={primary}>Enviar prueba</button>
                <button type="button" disabled={busy} onClick={disable} className={secondary}>Desactivar aquí</button>
              </>
            ) : <button type="button" onClick={enable} disabled={busy || !config?.configured || permission === 'denied'} className={primary}><BellRing aria-hidden="true" size={17} />Activar notificaciones</button>}
          </div>
          <details className="group mt-2">
            <summary className="summary-card flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-xl text-[13px] font-bold text-cs-muted hover:text-cs-ink"><ChevronDown aria-hidden="true" className="transition group-open:rotate-180" size={16} />Ver detalles</summary>
            <div className="space-y-2 pb-1 text-[13px] leading-5 text-cs-muted">
              <p>Envío automático: {config?.schedulerHealthy ? 'revisión reciente confirmada' : 'no confirmado'}.</p>
              {config?.configured && !config.schedulerHealthy && <p>La revisión automática del servidor todavía no está confirmada. Puedes probar los avisos; el envío automático requiere completar su configuración.</p>}
              {config?.reason === 'server-configuration' && <p>Falta completar la configuración privada de envío en el servidor. Conceder permiso al teléfono no basta.</p>}
              {config?.reason === 'database-configuration' && <p>El servidor no pudo consultar el estado de envíos. Revisa las tablas y permisos de push en Supabase.</p>}
              {configError && <p role="alert">{configError}</p>}
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => setInspection((current) => current + 1)} className={secondary}>Volver a comprobar</button>
                {permission === 'granted' && <button type="button" disabled={busy} onClick={testLocal} className={secondary}>Probar permiso del dispositivo</button>}
              </div>
              <p className="text-xs">Los avisos muestran un resumen sin nombres ni importes. Al cerrar sesión se desactivan en este dispositivo.</p>
            </div>
          </details>
        </>
      )}
      {busy && <p role="status" className="mt-2 text-[13px] text-cs-muted">Procesando…</p>}
      {message && <p role="status" className="mt-2 rounded-2xl bg-cs-sunken p-3 text-[13px] leading-5 text-cs-ink">{message}</p>}
    </section>
  )
}
