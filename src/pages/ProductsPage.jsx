import { useEffect, useMemo, useState } from 'react'
import { Archive, ChevronDown, ChevronRight, FileUp, LoaderCircle, Plus, RotateCcw, Search, Shapes } from 'lucide-react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import PageHeader from '../components/common/PageHeader'
import DownloadMenu from '../components/export/DownloadMenu'
import EmptyState from '../components/common/EmptyState'
import BarcodeScanButton from '../components/common/BarcodeScanner'
import ProductImport from '../components/products/ProductImport'
import { Card, Field, MoneyField } from '../components/sales/SaleFormParts'
import { usePacaData } from '../context/PacaDataContext'
import { useBusinessSetup } from '../hooks/useBusinessSetup'
import { formatCurrency } from '../utils/currency'
import { friendlyErrorMessage } from '../utils/errorMessages'
import { buildVariantCombinations, MAX_PRODUCT_VARIANTS, parseVariantValues, productAttributeLabel, productAttributeOptions, variantKey, variantLabel } from '../utils/productVariants'

const clean = (value) => value.trim().replace(/\s+/g, ' ')

function formFromProduct(product) {
  if (!product) return { id: null, name: '', brand: '', categoryId: '', salePrice: '', attributes: [], valueTexts: ['', ''], overrides: {} }
  const active = product.variants.filter((variant) => variant.isActive)
  const unique = (field) => [...new Map(active.map((variant) => [variant[field].toLocaleLowerCase('es'), variant[field]])).values()].filter(Boolean)
  const overrides = {}
  active.forEach((variant) => { overrides[variantKey(variant)] = { salePrice: variant.salePrice === null ? '' : String(variant.salePrice), sku: variant.sku, barcode: variant.barcode ?? '' } })
  return {
    id: product.id,
    name: product.name,
    brand: product.brand ?? '',
    categoryId: product.categoryId,
    salePrice: String(product.salePrice),
    attributes: product.attributes.map((attribute) => ({ key: attribute.key, label: attribute.label ?? '' })),
    valueTexts: [unique('value1').join(', '), unique('value2').join(', ')],
    overrides,
  }
}

export default function ProductsPage() {
  const { data, isLoading, saveProduct, importProducts, archiveProduct } = usePacaData()
  const [params] = useSearchParams()
  const { productId } = useParams()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const isImporting = productId === 'importar'
  const editingId = productId !== 'nuevo' && !isImporting ? productId : null
  const isCreating = productId === 'nuevo'
  const editing = data.products.find((product) => product.id === editingId)

  const products = useMemo(() => {
    const needle = clean(query).toLocaleLowerCase('es')
    return data.products.filter((product) => product.isArchived === showArchived
      && (!needle || product.name.toLocaleLowerCase('es').includes(needle)
        || product.brand.toLocaleLowerCase('es').includes(needle)
        || product.categoryName.toLocaleLowerCase('es').includes(needle)
        || product.variants.some((variant) => variant.sku.toLocaleLowerCase('es').includes(needle) || variant.barcode === clean(query))))
  }, [data.products, query, showArchived])
  const archivedCount = data.products.filter((product) => product.isArchived).length

  const productColumns = [
    { key: 'name', label: 'Producto' },
    { key: 'brand', label: 'Marca' },
    { key: 'categoryName', label: 'Categoría' },
    { key: 'variants', label: 'Variantes', type: 'number', value: (product) => product.variants.filter((variant) => variant.isActive).length },
    { key: 'skus', label: 'Códigos', pdf: false, value: (product) => product.variants.map((variant) => variant.sku).filter(Boolean).join(' | ') },
    { key: 'salePrice', label: 'Precio', type: 'money' },
  ]
  // Los productos llegan completos: se descarga la pestaña y búsqueda actuales.
  const getReport = async () => ({
    title: 'Productos', fileBase: showArchived ? 'productos-archivados' : 'productos',
    filterLabel: [showArchived ? 'Archivados' : 'Activos', clean(query) && `Búsqueda “${clean(query)}”`].filter(Boolean).join(' · '),
    columns: productColumns, rows: products,
  })

  if (isImporting) {
    return <ProductImport existingNames={data.products.map((product) => product.name)} importProducts={importProducts} onDone={() => navigate('/productos')} />
  }

  if (isCreating || editing) {
    return <ProductForm key={editing?.id ?? 'new'} product={editing} categories={data.categories} onDone={() => navigate('/productos')} saveProduct={saveProduct} archiveProduct={archiveProduct} returnTo={params.get('volver')} />
  }

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title="Productos" eyebrow={`${data.products.length - archivedCount} ${data.products.length - archivedCount === 1 ? 'activo' : 'activos'}`} backTo="/mas" actions={<DownloadMenu getReport={getReport} />} />
      <div className="page-content max-w-3xl space-y-4 pb-5 pt-3 md:pb-8">
        <div className="flex items-center gap-2">
          <label className="flex min-h-[3.25rem] min-w-0 flex-1 items-center gap-2 rounded-2xl bg-cs-surface px-4 shadow-cs-card focus-within:ring-2 focus-within:ring-cs-focus">
            <Search aria-hidden="true" className="shrink-0 text-cs-muted" size={19} />
            <span className="sr-only">Buscar producto</span>
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar por nombre, marca o código" className="min-h-11 min-w-0 flex-1 self-stretch bg-transparent text-[15px] font-medium outline-none placeholder:text-cs-muted" />
          </label>
          <BarcodeScanButton compact label="Buscar por código de barras" onCode={setQuery} />
          <button type="button" onClick={() => navigate('/productos/nuevo')} className="auth-primary inline-flex min-h-[3.25rem] shrink-0 items-center gap-1.5 rounded-2xl bg-cs-accent px-4 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover"><Plus aria-hidden="true" size={18} strokeWidth={2.6} /><span>Nuevo<span className="hidden sm:inline"> producto</span></span></button>
        </div>
        <button type="button" onClick={() => navigate('/productos/importar')} className="summary-card inline-flex min-h-11 items-center gap-1.5 rounded-xl text-sm font-bold text-cs-accent"><FileUp aria-hidden="true" size={17} />Cargar varios desde Excel</button>
        {archivedCount > 0 && (
          <nav className="grid grid-cols-2 rounded-full bg-cs-sunken p-1 sm:w-fit" aria-label="Estado de productos">
            <button type="button" aria-pressed={!showArchived} onClick={() => setShowArchived(false)} className={segmentClass(!showArchived)}>Activos</button>
            <button type="button" aria-pressed={showArchived} onClick={() => setShowArchived(true)} className={segmentClass(showArchived)}>Archivados ({archivedCount})</button>
          </nav>
        )}
        {products.length === 0 ? (
          isLoading ? <p className="rounded-3xl bg-cs-surface p-5 text-[15px] font-semibold text-cs-muted shadow-cs-card">Cargando productos…</p>
            : <EmptyState icon={Shapes} title={query ? 'Sin resultados' : 'Aún no tienes productos'} description={query ? 'Prueba con otro nombre o crea el producto.' : 'Crea un producto con sus tallas, colores u otras características para comprarlo por unidad.'} />
        ) : (
          <ul className="overflow-hidden rounded-3xl bg-cs-surface shadow-cs-card" aria-label="Productos">
            {products.map((product) => {
              const active = product.variants.filter((variant) => variant.isActive)
              return (
                <li key={product.id} className="border-b border-cs-line last:border-0">
                  <button type="button" onClick={() => navigate('/productos/' + product.id)} className="summary-card flex min-h-[4.25rem] w-full items-center gap-3 px-4 py-3 text-left hover:bg-[#fbfcfd] sm:px-5">
                    <span className="min-w-0 flex-1">
                      <b className="block truncate text-[15px]">{product.name}{product.brand ? <span className="font-semibold text-cs-muted"> · {product.brand}</span> : null}</b>
                      <span className="block truncate text-[13px] text-cs-muted">{product.categoryName} · {product.attributes.length ? `${active.length} ${active.length === 1 ? 'variante' : 'variantes'} · ${product.attributes.map(productAttributeLabel).join(' y ')}` : 'Sin variantes'}</span>
                    </span>
                    <b className="shrink-0 text-[15px] tabular-nums">{formatCurrency(product.salePrice)}</b>
                    <ChevronRight aria-hidden="true" className="shrink-0 text-cs-muted" size={18} />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}

const NEW_CATEGORY = '__new__'
const sameName = (a, b) => a.trim().replace(/\s+/g, ' ').toLocaleLowerCase('es') === b.trim().replace(/\s+/g, ' ').toLocaleLowerCase('es')

function ProductForm({ product, categories, onDone, saveProduct, archiveProduct, returnTo }) {
  const { createCategory } = useBusinessSetup()
  const [form, setForm] = useState(() => formFromProduct(product))
  const [newCategory, setNewCategory] = useState(null)
  const [addedCategories, setAddedCategories] = useState([])
  const [isAddingCategory, setIsAddingCategory] = useState(false)
  // La categoría recién creada se muestra aunque la lista aún no se haya recargado.
  const categoryOptions = useMemo(() => [...categories, ...addedCategories.filter((added) => !categories.some((category) => category.id === added.id))], [categories, addedCategories])

  async function addCategory() {
    const name = (newCategory ?? '').trim().replace(/\s+/g, ' ')
    if (!name || name.length > 80) return setMessage('Escribe el nombre de la categoría (máximo 80 caracteres).')
    const existing = categoryOptions.find((category) => sameName(category.name, name))
    if (existing) { setForm((current) => ({ ...current, categoryId: existing.id })); setNewCategory(null); return }
    setIsAddingCategory(true)
    setMessage('')
    try {
      const created = await createCategory(name)
      if (!created?.id) throw new Error('No pudimos confirmar la categoría. Revisa la lista e intenta de nuevo.')
      setAddedCategories((current) => [...current, { id: created.id, name: created.name || name }])
      setForm((current) => ({ ...current, categoryId: created.id }))
      setNewCategory(null)
    } catch (error) {
      setMessage(friendlyErrorMessage(error, 'No fue posible crear la categoría.'))
    } finally {
      setIsAddingCategory(false)
    }
  }
  const [message, setMessage] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const lockedAttributes = Boolean(product)
  const selectedKeys = form.attributes.map((attribute) => attribute.key)

  const combinations = useMemo(() => {
    const lists = form.attributes.map((_, index) => parseVariantValues(form.valueTexts[index]))
    if (lists.some((list) => list.length === 0)) return []
    return buildVariantCombinations(lists)
  }, [form.attributes, form.valueTexts])
  const tooMany = combinations.length > MAX_PRODUCT_VARIANTS

  const update = (field, value) => { setForm((current) => ({ ...current, [field]: value })); setMessage('') }
  const toggleAttribute = (key) => {
    setForm((current) => {
      if (current.attributes.some((attribute) => attribute.key === key)) {
        const index = current.attributes.findIndex((attribute) => attribute.key === key)
        const valueTexts = current.valueTexts.filter((_, position) => position !== index)
        return { ...current, attributes: current.attributes.filter((attribute) => attribute.key !== key), valueTexts: [...valueTexts, ''].slice(0, 2) }
      }
      if (current.attributes.length >= 2) return current
      return { ...current, attributes: [...current.attributes, { key, label: '' }] }
    })
    setMessage('')
  }
  const setValueText = (index, value) => update('valueTexts', form.valueTexts.map((text, position) => position === index ? value : text))
  const setOverride = (key, field, value) => update('overrides', { ...form.overrides, [key]: { ...form.overrides[key], [field]: value } })

  async function submit(event) {
    event.preventDefault()
    const name = clean(form.name)
    const salePrice = Number(form.salePrice)
    if (!name || name.length > 80) return setMessage('Escribe el nombre del producto (máximo 80 caracteres).')
    if (newCategory !== null) return setMessage('Toca "Agregar" para crear la categoría, o elige una de la lista.')
    if (!form.categoryId) return setMessage('Elige una categoría.')
    if (!(salePrice > 0)) return setMessage('Escribe un precio de venta mayor que cero.')
    if (form.attributes.some((attribute) => attribute.key === 'custom' && !clean(attribute.label))) return setMessage('Escribe el nombre de la característica personalizada.')
    if (combinations.length === 0) return setMessage('Escribe al menos un valor para cada característica.')
    if (tooMany) return setMessage(`Un producto admite como máximo ${MAX_PRODUCT_VARIANTS} variantes.`)
    const variants = []
    for (const combination of combinations) {
      const override = form.overrides[variantKey(combination)] ?? {}
      const price = override.salePrice === '' || override.salePrice === undefined ? null : Number(override.salePrice)
      if (price !== null && !(price > 0)) return setMessage(`Revisa el precio de ${variantLabel(combination)}.`)
      const barcode = (override.barcode ?? '').replace(/\s+/g, '')
      if (barcode && !/^[0-9A-Za-z\-.]{3,64}$/.test(barcode)) return setMessage(`Revisa el código de barras de ${variantLabel(combination)}: solo números y letras.`)
      variants.push({ ...combination, salePrice: price, sku: clean(override.sku ?? ''), barcode })
    }
    setIsSaving(true)
    try {
      await saveProduct({
        id: form.id,
        name,
        brand: clean(form.brand),
        categoryId: form.categoryId,
        salePrice,
        attributes: form.attributes.map((attribute) => attribute.key === 'custom' ? { key: 'custom', label: clean(attribute.label) } : { key: attribute.key }),
        variants,
      })
      if (returnTo === 'compra') window.history.back()
      else onDone()
    } catch (error) {
      setMessage(friendlyErrorMessage(error, 'No fue posible guardar el producto.'))
    } finally {
      setIsSaving(false)
    }
  }

  async function toggleArchive() {
    if (!window.confirm(product.isArchived ? '¿Reactivar este producto?' : '¿Archivar este producto? Dejará de aparecer al registrar compras. Se conservan sus compras.')) return
    setIsSaving(true)
    try { await archiveProduct(product.id, !product.isArchived); onDone() }
    catch (error) { setMessage(friendlyErrorMessage(error, 'No fue posible cambiar el estado del producto.')) }
    finally { setIsSaving(false) }
  }

  return (
    <div className="min-h-full bg-cs-canvas text-cs-ink">
      <PageHeader title={product ? 'Editar producto' : 'Nuevo producto'} backTo="/productos" />
      <div className="page-content max-w-3xl pb-[calc(6.5rem+env(safe-area-inset-bottom))] pt-3 lg:pb-8">
        <form className="space-y-4" onSubmit={submit}>
          <Card title="Datos del producto">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nombre"><input maxLength="80" value={form.name} onChange={(event) => update('name', event.target.value)} placeholder="Ej. Base líquida" className="auth-input" /></Field>
              <Field label="Marca (opcional)"><input maxLength="60" value={form.brand} onChange={(event) => update('brand', event.target.value)} className="auth-input" /></Field>
              <Field label="Categoría">
                <select value={newCategory !== null ? NEW_CATEGORY : form.categoryId} onChange={(event) => {
                  if (event.target.value === NEW_CATEGORY) { setNewCategory(''); setMessage(''); return }
                  setNewCategory(null)
                  update('categoryId', event.target.value)
                }} className={`auth-input ${form.categoryId || newCategory !== null ? '' : 'text-cs-muted'}`}>
                  <option value="" disabled>Elige…</option>
                  {categoryOptions.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                  <option value={NEW_CATEGORY}>+ Nueva categoría…</option>
                </select>
              </Field>
              {newCategory !== null && (
                <div className="flex items-end gap-2 sm:col-span-2">
                  <div className="min-w-0 flex-1"><Field label="Nombre de la nueva categoría">
                    <input autoFocus maxLength="80" value={newCategory} onChange={(event) => setNewCategory(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addCategory() } }} placeholder="Ej. Maquillaje" className="auth-input" />
                  </Field></div>
                  <button type="button" onClick={addCategory} disabled={isAddingCategory} className="inline-flex min-h-12 shrink-0 items-center gap-2 rounded-2xl bg-cs-accent px-4 text-[15px] font-bold text-white hover:bg-cs-accent-hover disabled:opacity-60">
                    {isAddingCategory ? <LoaderCircle aria-hidden="true" className="animate-spin" size={17} /> : <Plus aria-hidden="true" size={17} />}Agregar
                  </button>
                </div>
              )}
              <MoneyField label="Precio de venta" required value={form.salePrice} onChange={(value) => update('salePrice', value)} />
            </div>
          </Card>

          <Card title="Características">
            <p className="mb-3 text-[13px] text-cs-muted">Elige hasta 2. Si no tiene, déjalo así.</p>
            <div role="group" aria-label="Características del producto" className="flex flex-wrap gap-2">
              {productAttributeOptions.map((option) => {
                const selected = selectedKeys.includes(option.key)
                const disabled = lockedAttributes || (!selected && form.attributes.length >= 2)
                return <button key={option.key} type="button" aria-pressed={selected} disabled={disabled} onClick={() => toggleAttribute(option.key)} className={`summary-card min-h-11 rounded-full px-4 text-sm font-bold ring-1 disabled:opacity-45 ${selected ? 'bg-cs-accent-soft text-cs-on-accent-soft ring-cs-accent' : 'bg-cs-surface text-cs-ink ring-cs-line'}`}>{option.label}</button>
              })}
            </div>
            {lockedAttributes && <p className="mt-2 text-[13px] text-cs-muted">Las características no cambian en un producto ya creado; sí puedes agregar o quitar valores.</p>}
            <div className="mt-4 space-y-3">
              {form.attributes.map((attribute, index) => (
                <div key={attribute.key} className="space-y-3 rounded-2xl bg-cs-sunken p-3">
                  {attribute.key === 'custom' && <Field label="Nombre de la característica"><input maxLength="30" disabled={lockedAttributes} value={attribute.label} onChange={(event) => update('attributes', form.attributes.map((item) => item.key === 'custom' ? { ...item, label: event.target.value } : item))} placeholder="Ej. Aroma" className="auth-input" /></Field>}
                  <Field label={`Valores de ${attribute.key === 'custom' ? (clean(attribute.label) || 'la característica') : productAttributeLabel(attribute).toLocaleLowerCase('es')}, separados por coma`}>
                    <input value={form.valueTexts[index]} onChange={(event) => setValueText(index, event.target.value)} placeholder={attribute.key === 'size' ? 'Ej. 38, 39, 40' : attribute.key === 'color' ? 'Ej. Negro, Blanco' : 'Ej. Pequeño, Grande'} className="auth-input" />
                  </Field>
                </div>
              ))}
            </div>
            {form.attributes.length > 0 && (
              <p role={tooMany ? 'alert' : undefined} className={`mt-3 rounded-2xl p-3 text-sm font-semibold tabular-nums ${tooMany ? 'bg-cs-danger-soft text-cs-danger' : 'bg-cs-accent-soft text-cs-on-accent-soft'}`}>
                {tooMany ? `${combinations.length} combinaciones: el máximo es ${MAX_PRODUCT_VARIANTS}. Quita algunos valores.` : `${combinations.length} ${combinations.length === 1 ? 'variante' : 'variantes'}`}
              </p>
            )}
          </Card>

          {combinations.length > 0 && !tooMany && (
            <Card title="Precio y códigos por variante">
              <details className="group">
                <summary className="summary-card flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-xl text-[13px] font-bold text-cs-accent"><ChevronDown aria-hidden="true" className="transition group-open:rotate-180" size={16} />Opcional: precio distinto, código de barras o código propio</summary>
                <ul className="mt-2 space-y-3">
                  {combinations.map((combination) => {
                    const key = variantKey(combination)
                    const label = variantLabel(combination)
                    return (
                      <li key={key} className="rounded-2xl bg-cs-sunken p-3">
                        <b className="block text-sm">{label}</b>
                        <div className="mt-2 grid grid-cols-2 gap-2">
                          <MoneyField label="Precio" ariaLabel={`Precio de ${label}`} value={form.overrides[key]?.salePrice ?? ''} onChange={(value) => setOverride(key, 'salePrice', value)} />
                          <Field label="Código propio"><input aria-label={`Código de ${label}`} maxLength="60" value={form.overrides[key]?.sku ?? ''} onChange={(event) => setOverride(key, 'sku', event.target.value)} className="auth-input" /></Field>
                        </div>
                        <div className="mt-2 flex items-end gap-2">
                          <div className="min-w-0 flex-1"><Field label="Código de barras"><input aria-label={`Código de barras de ${label}`} inputMode="numeric" maxLength="64" value={form.overrides[key]?.barcode ?? ''} onChange={(event) => setOverride(key, 'barcode', event.target.value)} className="auth-input" /></Field></div>
                          <BarcodeScanButton compact label={`Escanear código de ${label}`} onCode={(code) => setOverride(key, 'barcode', code)} />
                        </div>
                      </li>
                    )
                  })}
                </ul>
                <p className="mt-2 text-[13px] text-cs-muted">Sin precio propio, la variante usa el precio del producto.</p>
              </details>
            </Card>
          )}

          {message && <p role="alert" className="rounded-2xl bg-cs-danger-soft p-3 text-sm font-semibold text-cs-danger">{message}</p>}
          <div className="fixed inset-x-0 bottom-0 z-40 border-t border-cs-line bg-cs-surface/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur lg:static lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
            <div className="mx-auto flex max-w-2xl items-center gap-2 lg:max-w-none">
              {product && <button type="button" onClick={toggleArchive} disabled={isSaving} className="summary-card inline-flex min-h-[3.25rem] items-center justify-center gap-2 rounded-2xl bg-cs-surface px-4 text-sm font-bold text-cs-ink ring-1 ring-cs-line-strong disabled:opacity-50">{product.isArchived ? <RotateCcw aria-hidden="true" size={17} /> : <Archive aria-hidden="true" size={17} />}{product.isArchived ? 'Reactivar' : 'Archivar'}</button>}
              <button type="submit" disabled={isSaving} className="auth-primary inline-flex min-h-[3.25rem] flex-1 items-center justify-center gap-2 rounded-2xl bg-cs-accent px-5 text-[15px] font-extrabold text-white hover:bg-cs-accent-hover disabled:opacity-60 lg:flex-none">
                {isSaving && <LoaderCircle aria-hidden="true" className="animate-spin" size={18} />}{isSaving ? 'Guardando…' : 'Guardar producto'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}

function segmentClass(selected) {
  return `summary-card flex min-h-10 items-center justify-center rounded-full px-4 text-sm font-bold ${selected ? 'bg-cs-surface text-cs-ink shadow-[0_1px_2px_rgba(11,27,58,0.1)]' : 'text-cs-muted'}`
}
