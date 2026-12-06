import { useLayoutEffect, useRef } from 'react'

// Muestra una cifra completa en una sola línea. Si no cabe en su espacio, reduce
// la letra hasta que quepa (nunca la corta con "…"); las cifras que caben no cambian.
export default function FitAmount({ as: Tag = 'span', className = '', minSize = 12, children }) {
  const ref = useRef(null)

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return undefined
    const fit = () => {
      element.style.fontSize = ''
      let size = parseFloat(getComputedStyle(element).fontSize)
      while (element.scrollWidth > element.clientWidth + 0.5 && size > minSize) {
        size -= 1
        element.style.fontSize = `${size}px`
      }
    }
    fit()
    // La tipografía de la app llega después del primer dibujo y es más ancha: hay que volver a medir.
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined
    fonts?.ready.then(fit)
    fonts?.addEventListener?.('loadingdone', fit)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit)
    observer?.observe(element.parentElement ?? element)
    return () => {
      observer?.disconnect()
      fonts?.removeEventListener?.('loadingdone', fit)
    }
  }, [children, minSize])

  return <Tag ref={ref} className={`block min-w-0 max-w-full overflow-hidden whitespace-nowrap ${className}`}>{children}</Tag>
}
