// Solo para mostrar: redondea al córdoba entero. Los cálculos y los campos de
// entrada siguen usando el valor exacto.
const cordobaFormatter = new Intl.NumberFormat('es-NI', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
})

export function formatCurrency(value) {
  const rounded = Math.round(Number(value) || 0)
  return `C$${cordobaFormatter.format(rounded === 0 ? 0 : rounded)}`
}

// Con centavos: solo para el arqueo de caja, donde un faltante de C$0.40 debe verse.
const exactFormatter = new Intl.NumberFormat('es-NI', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
export function formatCurrencyExact(value) {
  return `C$${exactFormatter.format(Number(value) || 0)}`
}
