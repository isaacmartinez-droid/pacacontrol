import { useState } from 'react'
import { CircleAlert, CircleCheck, Download, FileUp, LoaderCircle } from 'lucide-react'
import PageHeader from '../common/PageHeader'
import { Card } from '../sales/SaleFormParts'
import { friendlyErrorMessage } from '../../utils/errorMessages'
import { buildImportTemplate, parseCsv, rowsToProducts } from '../../utils/productImport'
import { variantLabel } from '../../utils/productVariants'

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([buildImportTemplate()], { type: 'text/csv;charset=utf-8' }))
  const anchor = Object.assign(document.createElement('a'), { href: url, download: 'plantilla-productos.csv' })
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// Cargar productos desde una hoja de cálculo: plantilla, vista previa con
// errores por fila y guardado de todo junto (si algo falla, no se guarda nada).
export default function ProductImport({ existingNames, importProducts, onDone }) {
  const [fileName, setFileName] = useState('')
  const [result, setResult] = useState(null)
  const [message, setMessage] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [saved, setSaved] = useState(0)

  async function readFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    setMessage(''); setResult(null); setSaved(0)
    if (!file) return
    setFileName(file.name)
    if (!/\.(csv|txt)$/i.test(file.name)) {
      setMessage('Guarda tu hoja como CSV: en Excel o Google Sheets usa Archivo > Guardar como (o Descargar) > CSV, y súbela de nuevo.')
      return
    }
    if (file.size > 2_000_000) { setMessage('El archivo es muy grande. Divide la lista en partes de hasta 500 productos.'); return }
    setResult(rowsToProducts(parseCsv(await file.text()), existingNames))
  }

  async function save() {
    setIsSaving(true); setMessage('')
    try {
      const count = await importProducts(result.products)
      setSaved(count ?? result.products.length)
      setResult(null)
    } catch (error) {
      setMessage(friendlyErrorMessage(error, 'No fue posible guardar los productos. No se guardó ninguno.'))
    } finally {
      setIsSaving(false)
    }
  }

  const variantCount = result?.products.reduce((sum, product) => sum + product.variants.length, 0) ?? 0
  const canSave = result && result.errors.length === 0 && result.products.length > 0

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Cargar productos" backTo="/productos" />
      <div className="page-content max-w-3xl space-y-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))] pt-3 lg:pb-8">
        <Card title="1. Llena la plantilla">
          <p className="text-[15px] leading-6 text-cs-muted">Una fila por variante. Las filas con el mismo nombre forman un producto. Marca, características, precio de la variante y códigos son opcionales.</p>
          <button type="button" onClick={downloadTemplate} className="summary-card mt-3 inline-flex min-h-12 items-center gap-2 rounded-2xl bg-cs-surface px-4 text-[15px] font-bold text-cs-accent ring-1 ring-cs-line-strong/60 hover:ring-cs-accent"><Download aria-hidden="true" size={18} />Descargar plantilla</button>
        </Card>

        <Card title="2. Súbela como CSV">
          <label className="summary-card flex min-h-[4.5rem] cursor-pointer items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-cs-line-strong/60 bg-cs-sunken px-4 text-center text-[15px] font-bold hover:border-cs-accent">
            <FileUp aria-hidden="true" size={20} />{fileName ? `Cambiar archivo (${fileName})` : 'Elegir archivo .csv'}
            <input type="file" accept=".csv,text/csv,.txt" onChange={readFile} className="sr-only" />
          </label>
          <p className="mt-2 text-[13px] text-cs-muted">¿Lo tienes en Excel? Usa Archivo &gt; Guardar como &gt; CSV.</p>
        </Card>

        {saved > 0 && <p role="status" className="flex items-center gap-2 rounded-2xl bg-emerald-50 p-4 text-[15px] font-bold text-emerald-800"><CircleCheck aria-hidden="true" size={20} />Se guardaron {saved} {saved === 1 ? 'producto' : 'productos'}.</p>}
        {message && <p role="alert" className="flex gap-2 rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger"><CircleAlert aria-hidden="true" className="shrink-0" size={18} />{message}</p>}

        {result && (
          <Card title="3. Revisa antes de guardar">
            <p className="text-[15px] font-semibold tabular-nums">{result.products.length} {result.products.length === 1 ? 'producto' : 'productos'} · {variantCount} {variantCount === 1 ? 'variante' : 'variantes'} · {result.rowCount} filas</p>
            {result.errors.length > 0 && (
              <div className="mt-3 rounded-2xl bg-cs-danger-soft p-3">
                <p className="text-sm font-bold text-cs-danger">Corrige {result.errors.length === 1 ? 'esta fila' : `estas ${result.errors.length} filas`} y sube el archivo otra vez:</p>
                <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto text-sm text-cs-danger">
                  {result.errors.slice(0, 100).map((error, index) => <li key={index}><b className="tabular-nums">Fila {error.row}:</b> {error.message}</li>)}
                </ul>
              </div>
            )}
            {result.products.length > 0 && (
              <ul className="mt-3 max-h-80 divide-y divide-cs-line overflow-y-auto rounded-2xl ring-1 ring-cs-line" aria-label="Productos a guardar">
                {result.products.slice(0, 200).map((product) => (
                  <li key={product.name} className="px-3 py-2.5">
                    <b className="block text-[15px]">{product.name}{product.brand ? <span className="font-semibold text-cs-muted"> · {product.brand}</span> : null}</b>
                    <span className="block text-[13px] text-cs-muted">{product.category} · C${product.sale_price.toLocaleString('es')} · {product.variants.map((variant) => variantLabel({ value1: variant.value_1, value2: variant.value_2 })).join(', ')}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-cs-line bg-cs-surface/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur lg:static lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
          <div className="mx-auto flex max-w-2xl gap-2 lg:max-w-none">
            {saved > 0 ? (
              <button type="button" onClick={onDone} className="auth-primary inline-flex min-h-[3.25rem] flex-1 items-center justify-center rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover lg:flex-none">Ver mis productos</button>
            ) : (
              <button type="button" onClick={save} disabled={!canSave || isSaving} className="auth-primary inline-flex min-h-[3.25rem] flex-1 items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-50 lg:flex-none">
                {isSaving && <LoaderCircle aria-hidden="true" className="animate-spin" size={18} />}
                {isSaving ? 'Guardando…' : canSave ? `Guardar ${result.products.length} ${result.products.length === 1 ? 'producto' : 'productos'}` : 'Guardar productos'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
