// Genera errores-sql.json y la tabla de escrituras.md a partir de las funciones
// que quedan vigentes tras aplicar supabase/migrations en una base temporal.
// Requiere npm ci en la raíz del repositorio.
//   node backend/spec/generate-errors.mjs           escribe los archivos
//   node backend/spec/generate-errors.mjs --check   falla si están desactualizados
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'

// [patrón del mensaje SQL, código, HTTP]. Gana la primera coincidencia.
const rules = [
  [/^Debes iniciar ses/, 'unauthorized', 401],
  [/no tiene acceso activo/, 'account_inactive', 403],
  [/permisos de administrador/, 'admin_required', 403],
  [/^El registro no pertenece|cambiar el propietario/, 'forbidden', 403],
  [/^No encontramos el perfil|No se creó el perfil/, 'profile_not_found', 404],
  [/^No encontramos esa cuenta|cuenta de acceso no existe/, 'account_not_found', 404],
  [/^No se encontr. el pedido/, 'sale_not_found', 404],
  [/^No se encontr. la (paca|compra)/, 'purchase_not_found', 404],
  [/^No se encontr. el gasto/, 'expense_not_found', 404],
  [/^El cliente no existe/, 'customer_not_found', 422],
  [/categoría no existe o no te/, 'category_not_found', 422],
  [/^Una paca elegida no existe|^El inventario no existe/, 'inventory_not_found', 422],
  [/no corresponde (con|a) |no corresponde al inventario|Una categoría no pertenece/, 'inventory_mismatch', 422],
  [/mismo negocio|La paca del gasto no pertenece/, 'related_record_not_found', 422],
  [/solo tiene %|^Inventario insuficiente/, 'insufficient_stock', 409],
  [/ya tiene % piezas vendidas/, 'quantity_below_committed', 409],
  [/archivada\. Reactivala|^Reactiva la/, 'purchase_archived', 409],
  [/ya esta pagado/, 'sale_already_paid', 409],
  [/^Primero registra el pago completo/, 'payment_required', 409],
  [/nuevo total es menor/, 'total_below_paid', 409],
  [/gastos antes de guardar el arqueo/, 'unknown_expense_methods', 409],
  [/ya fue completada/, 'onboarding_completed', 409],
  [/^Completa primero la configuración/, 'onboarding_required', 409],
  [/mediante su desglose/, 'expense_breakdown_required', 409],
  [/Ese usuario ya existe/, 'username_taken', 409],
  [/Ya existe una invitación/, 'invitation_exists', 409],
  [/invitación ya no está disponible/, 'invitation_unavailable', 409],
  [/quitarte tu propio acceso/, 'cannot_remove_own_admin', 409],
  [/^Elige un cliente/, 'customer_required', 422],
  [/costo real del delivery/, 'delivery_cost_required', 422],
  [/delivery no pueden? ser negativo/, 'invalid_delivery_amount', 422],
  [/recoge en tienda no lleva|mostrador no lleva/, 'delivery_not_allowed', 422],
  [/no pasa a En camino/, 'invalid_delivery_transition', 422],
  [/^Estado de entrega/, 'invalid_delivery_status', 422],
  [/^Forma de entrega|forma de entrega válida/, 'invalid_fulfillment_method', 422],
  [/^Estado de pago/, 'invalid_payment_status', 422],
  [/^M.todo de pago/, 'invalid_payment_method', 422],
  [/^El primer pago debe/, 'invalid_first_payment', 422],
  [/pagos parciales solo/, 'partial_payment_not_supported', 422],
  [/^Agrega al menos un|al menos un art|^Cada art.culo necesita/, 'items_required', 422],
  [/^No repitas la misma/, 'duplicate_item', 422],
  [/^Elige la paca exacta|^Revisa la categor.a y la paca/, 'inventory_required', 422],
  [/^Cada rengl|^Revisa las cantidades y precios|^Cada cantidad|^Cada precio|precio por pieza/, 'invalid_price_line', 422],
  [/otros? gastos?/, 'invalid_other_expenses', 422],
  [/motivo de daños/, 'invalid_damage', 422],
  [/^Nivel de precio/, 'invalid_price_level', 422],
  [/precio personalizado/, 'invalid_custom_price', 422],
  [/^Deben conservarse todas/, 'purchase_lines_mismatch', 422],
  [/nombres de categor|^Agrega las categor|necesita entre 1 y 100|necesita al menos una categor|Confirma entre 1 y 30/, 'invalid_categories', 422],
  [/precio (económico|normal) no puede superar/, 'price_order_invalid', 422],
  [/^Las reglas de precio|^Revisa los precios|^Los precios deben/, 'invalid_category_prices', 422],
  [/^La cantidad debe|^Las cantidades deben|^Revisa las cantidades de la paca/, 'invalid_quantity', 422],
  [/^Revisa la fecha|^Los costos no pueden|^La ganancia deseada|^El margen/, 'invalid_purchase_costs', 422],
  [/estado de archivo/, 'invalid_archive_state', 422],
  [/del gasto\.$/, 'invalid_expense', 422],
  [/^Elige un período/, 'invalid_period', 422],
  [/montos del arqueo/, 'invalid_cash_amount', 422],
  [/nombre de negocio/, 'invalid_business_name', 422],
  [/descripción de la actividad/, 'invalid_activity_description', 422],
  [/vocabulario|palabras personalizadas/, 'invalid_vocabulary', 422],
  [/cómo compras y vendes/, 'invalid_business_modes', 422],
  [/plantilla seleccionada/, 'template_unavailable', 422],
  [/avance de configuración/, 'invalid_onboarding_draft', 422],
  [/ersi(o|ó)n(es)? legal/, 'invalid_legal_version', 422],
  [/persona responsable|El usuario debe usar|correo de contacto|teléfono de contacto|plan seleccionado|vigencia de la invitación/, 'invalid_invitation', 422],
  [/^Selecciona una cuenta|^Estado de acceso|^Plan inv|^Rol inv/, 'invalid_account_update', 422],
]

// [HTTP, mensaje para el usuario, campo de details que recibe {}]
const codes = {
  // Acceso
  unauthorized: [401, 'Tu sesión venció. Vuelve a iniciar sesión.'],
  account_inactive: [403, 'Tu cuenta no tiene acceso activo. Contacta al administrador.'],
  admin_required: [403, 'Necesitas permisos de administrador.'],
  forbidden: [403, 'No tienes permiso para hacer este cambio.'],
  // No encontrado
  account_not_found: [404, 'No encontramos esa cuenta. Actualiza la lista.'],
  expense_not_found: [404, 'No encontramos este gasto. Actualiza la lista.'],
  profile_not_found: [404, 'No encontramos tu perfil. Contacta al administrador.'],
  purchase_not_found: [404, 'No encontramos esta compra. Actualiza la lista.'],
  sale_not_found: [404, 'No encontramos este pedido. Actualiza la lista.'],
  // Estado actual
  balance_changed: [409, 'El saldo cambió. Revísalo y vuelve a cobrar.'],
  cannot_remove_own_admin: [409, 'No puedes quitarte tu propio acceso de administrador.'],
  expense_breakdown_required: [409, 'Corrige los otros gastos desde su desglose.'],
  idempotency_key_reused: [409, 'Este envío ya se usó con otros datos. Revisa si se guardó antes de repetirlo.'],
  insufficient_stock: [409, 'No hay suficientes productos disponibles. Reduce la cantidad.', 'available'],
  invitation_exists: [409, 'Ya hay una invitación pendiente para ese usuario.'],
  invitation_unavailable: [409, 'Esta invitación ya no está disponible. Pide una nueva.'],
  onboarding_completed: [409, 'La configuración inicial ya está completa.'],
  onboarding_required: [409, 'Termina primero la configuración inicial.'],
  payment_required: [409, 'Cobra el pedido completo antes de prepararlo o entregarlo.'],
  purchase_archived: [409, 'Esta compra está en archivo. Reactívala para hacer cambios.'],
  quantity_below_committed: [409, 'La cantidad no puede ser menor que lo ya vendido o dañado.', 'committed'],
  request_in_progress: [409, 'Todavía se está guardando. Espera un momento e intenta de nuevo.'],
  sale_already_paid: [409, 'Este pedido ya está pagado.'],
  total_below_paid: [409, 'El total no puede ser menor que lo ya pagado. Revisa los productos.', 'paidAmount'],
  unknown_expense_methods: [409, 'Hay gastos sin medio de pago. Complétalos antes de guardar el arqueo.', 'count'],
  username_taken: [409, 'Ese usuario ya existe. Elige otro.'],
  // Petición mal formada
  idempotency_key_required: [400, 'No se pudo enviar. Actualiza la app e intenta de nuevo.'],
  invalid_body: [400, 'No se pudo leer la información. Actualiza la app e intenta de nuevo.'],
  // Ventas
  customer_conflict: [422, 'Elige un cliente existente o crea uno nuevo, no ambos.'],
  customer_not_found: [422, 'No encontramos ese cliente. Elige otro.'],
  customer_required: [422, 'Elige un cliente para enviar el pedido o dejar un saldo.'],
  delivery_cost_required: [422, 'Escribe cuánto cuesta el envío.'],
  delivery_not_allowed: [422, 'Un pedido para retirar no lleva costo ni cobro de envío.'],
  duplicate_item: [422, 'Hay un producto repetido. Agrupa sus precios en una sola línea.'],
  invalid_delivery_amount: [422, 'El envío no puede tener un monto negativo.'],
  invalid_delivery_status: [422, 'Elige un estado de entrega válido.'],
  invalid_delivery_transition: [422, 'Un pedido para retirar no puede pasar a En camino.'],
  invalid_first_payment: [422, 'El primer pago debe ser mayor que cero y menor que el total.'],
  invalid_fulfillment_method: [422, 'Elige retiro o envío.'],
  invalid_payment_method: [422, 'Elige un método de pago.'],
  invalid_payment_status: [422, 'Elige si está pagado, parcial o pendiente.'],
  invalid_price_line: [422, 'Revisa la cantidad y el precio de cada producto.'],
  inventory_mismatch: [422, 'Esa compra no corresponde a la categoría. Elige otra.'],
  inventory_not_found: [422, 'Ese inventario ya no está disponible. Elige otro.'],
  inventory_required: [422, 'Elige la categoría y la compra de cada producto.'],
  items_required: [422, 'Agrega al menos un producto con cantidad y precio.'],
  partial_payment_not_supported: [422, 'Por ahora solo puedes cobrar el saldo completo.'],
  // Compras e inventario
  category_not_found: [422, 'No encontramos esa categoría. Actualiza la lista.'],
  invalid_archive_state: [422, 'Revisa el motivo e intenta de nuevo.'],
  invalid_categories: [422, 'Revisa las categorías: agrega al menos una y no repitas nombres.'],
  invalid_category_prices: [422, 'Revisa los precios: deben ser mayores que cero.'],
  invalid_custom_price: [422, 'Escribe un precio personalizado mayor que cero.'],
  invalid_damage: [422, 'Revisa la cantidad dañada y escribe el motivo.'],
  invalid_other_expenses: [422, 'Cada otro gasto necesita un concepto y un monto mayor que cero.'],
  invalid_price_level: [422, 'Elige un nivel de precio.'],
  invalid_purchase_costs: [422, 'Revisa la fecha, los costos y la ganancia deseada.'],
  invalid_quantity: [422, 'Escribe cantidades enteras mayores que cero.'],
  price_order_invalid: [422, 'Ordena los precios: económico, normal y premium, de menor a mayor.'],
  purchase_lines_mismatch: [422, 'La compra cambió. Ábrela de nuevo antes de editarla.'],
  related_record_not_found: [422, 'No encontramos la compra elegida. Elige otra.'],
  // Gastos, caja y clientes
  invalid_amount: [422, 'Revisa el monto: usa hasta dos decimales.'],
  invalid_cash_amount: [422, 'Completa los montos del arqueo con cero o más.'],
  invalid_customer: [422, 'Revisa el nombre y el teléfono del cliente.'],
  invalid_expense: [422, 'Revisa el concepto, el monto, la fecha y el medio de pago.'],
  invalid_monthly_expense: [422, 'Revisa el concepto y el monto de la meta.'],
  invalid_notes: [422, 'Las notas admiten hasta 1000 caracteres.'],
  invalid_period: [422, 'Elige un período válido, sin fechas futuras.'],
  // Configuración y administración
  business_rule: [422, 'No se pudo guardar. Revisa los datos e intenta de nuevo.'],
  invalid_account_update: [422, 'Revisa el acceso, el plan y el rol de la cuenta.'],
  invalid_activity_description: [422, 'La descripción admite hasta 500 caracteres.'],
  invalid_business_modes: [422, 'Elige cómo compras y cómo vendes.'],
  invalid_business_name: [422, 'Escribe un nombre de negocio de hasta 120 caracteres.'],
  invalid_invitation: [422, 'Revisa los datos de la invitación.'],
  invalid_legal_version: [422, 'Actualiza la app para aceptar los términos vigentes.'],
  invalid_onboarding_draft: [422, 'No se pudo guardar tu avance. Intenta de nuevo.'],
  invalid_pricing_rules: [422, 'Revisa las reglas de precio.'],
  invalid_settings: [422, 'Revisa tus preferencias e intenta de nuevo.'],
  invalid_vocabulary: [422, 'Completa las cuatro palabras, de hasta 40 caracteres cada una.'],
  template_unavailable: [422, 'Esa plantilla ya no está disponible. Elige otra.'],
  // Servidor
  internal: [500, 'Ocurrió un error. Intenta de nuevo.'],
}

const migrations = new URL('../../supabase/migrations/', import.meta.url)
const db = new PGlite({ extensions: { pgcrypto } })
await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb not null default '{}');
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`)
for (const name of readdirSync(migrations).filter((file) => file.endsWith('.sql')).sort()) await db.exec(readFileSync(new URL(name, migrations), 'utf8'))
const { rows: functions } = await db.query(`select p.proname as name, pg_get_functiondef(p.oid) as definition
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prokind = 'f'
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  order by 1, pg_get_function_identity_arguments(p.oid)`)
await db.close()

const problems = []
const found = new Map()
for (const { name, definition } of functions) {
  const raises = [...definition.matchAll(/raise exception\s+'((?:[^']|'')*)'([^;]*);/gi)]
  if (raises.length !== (definition.match(/raise exception/gi) ?? []).length) problems.push(`No se pudieron leer todos los errores de ${name}.`)
  for (const [, message, options] of raises) {
    const rule = rules.find(([pattern]) => pattern.test(message))
    if (!rule) { problems.push(`Sin código: ${name}: ${message}`); continue }
    const [, code, status] = rule
    const sqlstate = options.match(/errcode\s*=\s*'(\w+)'/i)?.[1] ?? 'P0001'
    const key = `${sqlstate} ${message}`
    if (!found.has(key)) found.set(key, { message: message.replace(/%%|%/g, (match) => match === '%%' ? '%' : '{}'), sqlstate, code, status, functions: [] })
    const entry = found.get(key)
    if (!entry.functions.includes(name)) entry.functions.push(name)
    if (codes[code]?.[0] !== status) problems.push(`${code} no tiene mensaje o su HTTP no coincide.`)
  }
}
if (problems.length) { console.error([...new Set(problems)].join('\n')); process.exit(1) }

const errors = [...found.values()].sort((a, b) => a.status - b.status || a.code.localeCompare(b.code, 'es') || a.message.localeCompare(b.message, 'es') || a.sqlstate.localeCompare(b.sqlstate))
const json = JSON.stringify({
  description: 'codes: respuesta al usuario por código. errors: raise exception vigentes; {} es un valor variable que va a details[detailsFromPlaceholder].',
  codes: Object.fromEntries(Object.entries(codes).map(([code, [status, message, detail = null]]) => [code, { status, message, detailsFromPlaceholder: detail }])),
  errors,
}, null, 2) + '\n'
const table = ['| Código | HTTP | SQLSTATE | Mensaje SQL | Funciones |', '|---|---|---|---|---|',
  ...errors.map((row) => `| \`${row.code}\` | ${row.status} | ${row.sqlstate} | ${row.message} | ${row.functions.map((name) => `\`${name}\``).join(', ')} |`)].join('\n')
const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const doc = read('escrituras.md').replace(/<!-- tabla-errores -->[\s\S]*<!-- fin-tabla-errores -->/, () => `<!-- tabla-errores -->\n${table}\n<!-- fin-tabla-errores -->`)
for (const [name, content] of [['errores-sql.json', json], ['escrituras.md', doc]]) {
  if (!process.argv.includes('--check')) writeFileSync(new URL(name, import.meta.url), content)
  else if (read(name) !== content) { console.error(`Desactualizado: ${name}`); process.exitCode = 1 }
}
console.log(`${errors.length} mensajes, ${new Set(errors.map((row) => row.code)).size} códigos SQL, ${Object.keys(codes).length} códigos con mensaje`)
