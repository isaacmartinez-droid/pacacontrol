import { useEffect, useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

const STORAGE_KEY = 'pacacontrol:scroll:v1'
const WAIT_MS = 4000

// Abrir la app desde un enlace o una notificación usa la misma clave que la
// visita anterior: esa posición solo sirve al recargar o volver.
function readPositions(initialKey) {
  let positions = {}
  try { positions = JSON.parse(sessionStorage.getItem(STORAGE_KEY)) ?? {} } catch { /* Se empieza sin posiciones. */ }
  if (performance.getEntriesByType('navigation')[0]?.type === 'navigate') delete positions[initialKey]
  return positions
}

// Una pantalla nueva se abre arriba y enfoca su título, para que un lector de
// pantalla la anuncie. Al volver atrás se recupera la posición anterior. Cambiar
// solo un filtro de la URL no mueve la página.
export default function ScrollManager() {
  const { key, pathname } = useLocation()
  const navigationType = useNavigationType()
  const positions = useRef(null)
  positions.current ??= readPositions(key)
  const previousPath = useRef(null)

  useEffect(() => {
    window.history.scrollRestoration = 'manual'
    const save = () => {
      try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(Object.entries(positions.current).slice(-50)))) } catch { /* Solo se pierde la posición. */ }
    }
    window.addEventListener('pagehide', save)
    return () => window.removeEventListener('pagehide', save)
  }, [])

  useLayoutEffect(() => {
    const isFirst = previousPath.current === null
    const changedPage = previousPath.current !== pathname
    previousPath.current = pathname
    const target = navigationType === 'POP' ? positions.current[key] ?? 0 : 0
    let isDone = false
    const remember = () => { if (isDone) positions.current[key] = window.scrollY }
    window.addEventListener('scroll', remember, { passive: true })

    if (navigationType !== 'POP' && !changedPage) {
      isDone = true
      return () => window.removeEventListener('scroll', remember)
    }

    // El contenido puede tardar: se reintenta hasta que aparezca o la persona
    // empiece a usar la pantalla.
    const place = () => {
      window.scrollTo(0, target)
      const title = document.querySelector('main h1')
      if (title && !isFirst && changedPage && !document.activeElement?.matches('input, select, textarea')) {
        title.tabIndex = -1
        title.focus({ preventScroll: true })
      }
      if (title && Math.abs(window.scrollY - target) <= 1) finish()
    }
    const observer = new MutationObserver(place)
    const timer = window.setTimeout(finish, WAIT_MS)
    const interactions = ['pointerdown', 'wheel', 'keydown']
    function finish() {
      isDone = true
      observer.disconnect()
      window.clearTimeout(timer)
      interactions.forEach((name) => window.removeEventListener(name, finish))
    }
    interactions.forEach((name) => window.addEventListener(name, finish, { passive: true }))
    observer.observe(document.body, { childList: true, subtree: true })
    place()
    return () => {
      finish()
      window.removeEventListener('scroll', remember)
    }
  }, [key, pathname, navigationType])

  return null
}
