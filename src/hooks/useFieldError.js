import { useEffect, useState } from 'react'

// Error de un formulario y el campo que lo causó. `field` usa la misma ruta que
// la API ("items[0].priceLines[1].unitPrice"), que también es el `name` del
// campo: al fallar se lleva el foco allí.
export function useFieldError({ paused = false } = {}) {
  const [failure, setFailure] = useState(null)

  useEffect(() => {
    if (!failure?.field || paused) return
    const element = document.getElementsByName(failure.field)[0]
    element?.focus({ preventScroll: true })
    element?.scrollIntoView({ block: 'center' })
  }, [failure, paused])

  return {
    message: failure?.message ?? '',
    fail: (message, field) => setFailure({ message, field }),
    clear: () => setFailure(null),
    // Props del campo, y el texto para mostrarlo junto a él.
    fieldProps: (name) => ({ name, 'aria-invalid': failure?.field === name ? true : undefined }),
    textFor: (name) => failure?.field === name ? failure.message : '',
  }
}
