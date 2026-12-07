import { useEffect, useState } from 'react'
import { LoaderCircle } from 'lucide-react'

const RELOAD_KEY = 'pacacontrol:page-reload'

// Tras publicar una versión nueva, los archivos de la anterior dejan de existir.
// Recargar una vez trae los actuales; si vuelve a fallar, se muestra el aviso.
function reloadOnce() {
  try {
    if (!navigator.onLine || Date.now() - Number(sessionStorage.getItem(RELOAD_KEY)) < 60000) return false
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
  } catch { return false }
  window.location.reload()
  return true
}

// Pantalla que se descarga al abrirla por primera vez. A diferencia de
// React.lazy, un fallo de red se puede reintentar sin recargar la app.
export default function lazyPage(load) {
  let Component = null
  let pending = null

  function preload() {
    pending ??= load().then((module) => { Component = module.default }).catch((error) => {
      pending = null
      throw error
    })
    return pending
  }

  function LazyPage() {
    const [state, setState] = useState(Component ? 'ready' : 'loading')
    useEffect(() => {
      if (state !== 'loading') return undefined
      let cancelled = false
      preload().then(() => { if (!cancelled) setState('ready') }, () => { if (!cancelled && !reloadOnce()) setState('failed') })
      return () => { cancelled = true }
    }, [state])

    if (Component) return <Component />
    return (
      <div className="grid min-h-[60vh] place-items-center px-5 text-center text-sm font-bold text-brand-900">
        {state === 'failed'
          ? <div role="alert"><p>No pudimos abrir esta pantalla. Revisa tu señal.</p><button type="button" onClick={() => setState('loading')} className="mt-4 min-h-12 rounded-xl bg-brand-900 px-5 text-sm font-bold text-white">Reintentar</button></div>
          : <p role="status"><LoaderCircle aria-hidden="true" className="mx-auto mb-3 animate-spin text-brand-700" size={28} />Abriendo…</p>}
      </div>
    )
  }
  LazyPage.preload = preload
  return LazyPage
}
