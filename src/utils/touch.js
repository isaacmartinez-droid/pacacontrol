// Pantallas donde se escribe o se cuenta dinero: los avisos emergentes esperan.
export function isCaptureScreen(pathname) {
  return /\/(nueva|nuevo|editar)$/.test(pathname) || ['/gastos', '/caja', '/productos-danados'].includes(pathname)
}

// En el teclado del teléfono, "Listo" cierra el teclado en vez de enviar un
// formulario largo a medio llenar.
export function closeKeyboardOnEnter(event) {
  if (event.key !== 'Enter' || event.target.tagName !== 'INPUT' || !window.matchMedia('(pointer: coarse)').matches) return
  event.preventDefault()
  event.target.blur()
}
