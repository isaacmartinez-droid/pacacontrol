# Fase C: modelo de datos multi-negocio

**Estado:** propuesta para revisar. No se ha tocado ninguna base.
Complementa [producto.md](producto.md) (qué necesita cada giro y cómo cambian las pantallas) y parte de [la crítica del backend](../critica/backend-go-postgres.md).

## Qué resuelve

Hoy cada **usuario es un negocio** (`owner_id = auth.uid()`) y el inventario son **contadores por paca y categoría**. Eso impide:

- tener empleados con permisos distintos;
- tener más de una sucursal o bodega;
- vender productos con SKU, código de barras, tallas, colores o unidades como kg y metro;
- reconstruir el historial del inventario (kardex), hacer conteos físicos o vender sin conexión con seguridad.

## Principios

1. **Sin apagar el sistema.** Cada paso agrega columnas o tablas y rellena datos, y solo después retira lo viejo (patrón expandir y contraer).
2. **Los negocios actuales no notan el cambio.** Una cuenta con pacas sigue viendo "Pacas", "Piezas" y sus códigos `PAC-0001`.
3. **La base sigue protegiendo los datos.** RLS por negocio como segunda barrera, aunque Go ya valide.
4. **El inventario es un libro.** Las existencias se derivan de movimientos inmutables; nunca se edita un contador a mano.
5. **Dinero exacto** (`numeric`) y **cantidades decimales** (`numeric(14,3)`), porque hay kg, litros y metros.

## Modelo

### Negocio, personas y sucursales

```
tenants(id, name, country, currency, timezone, locale, template_key, settings jsonb, status, created_at)
memberships(tenant_id, user_id, role, status, allowed_location_ids uuid[], pin_hash,
            max_discount_percent, invited_by, created_at)                  -- PK (tenant_id, user_id)
locations(id, tenant_id, name, kind: store|warehouse, is_default, archived_at)
```

- **`tenants`** reemplaza la idea de "dueño = negocio". Las preferencias de `business_settings` y `business_profiles` pasan a `tenants.settings` o se quedan en sus tablas con `tenant_id`.
- **`timezone` y `currency`** por negocio. Elimina la zona fija (`America/Managua`) y el parche de `replace()` sobre funciones. Los cálculos de Go ya reciben `*time.Location`.
- **Roles iniciales:**

| Permiso | Dueño | Administrador | Cajero | Bodega |
|---|---|---|---|---|
| Vender, cobrar, ver pedidos | sí | sí | sí | no |
| Ver costos, ganancias y reportes | sí | sí | no | no |
| Compras, recepción, conteos, transferencias | sí | sí | no | sí |
| Gastos y arqueo | sí | sí | solo su caja | no |
| Precios, catálogo y preferencias | sí | sí | no | no |
| Empleados, sucursales y plan | sí | no | no | no |

Los permisos se aplican en Go (un `authorize(role, acción)` por ruta) **y** en RLS para lo más sensible: costos y gastos.

### Catálogo

```
categories(id, tenant_id, parent_id, name, …)                          -- se conserva, con tenant_id
units(code, name, allows_decimals)                                     -- unit, kg, g, lb, l, m, box…
products(id, tenant_id, category_id, name, brand, unit_code, track_stock, tax_rate, is_active)
product_variants(id, tenant_id, product_id, sku, attributes jsonb, price, cost, min_stock, is_active)
product_packages(id, tenant_id, variant_id, name, units_per_package, price)   -- "Caja de 24"
barcodes(tenant_id, code, variant_id, package_id)                    -- unique (tenant_id, code)
price_lists(id, tenant_id, name) / price_list_items(price_list_id, variant_id, min_qty, price)  -- mayoreo
```

- **Presentaciones:** una caja de 24 es una presentación de la variante unidad, con su propio precio y código de barras. Al venderla, el inventario baja 24 unidades. Por eso los códigos de barras viven en su propia tabla: un código apunta a una variante o a una presentación, y es único por negocio.

- **`attributes`** guarda talla, color y similares (`{"talla":"M","color":"Rojo"}`). La matriz talla × color de ropa genera una variante por combinación.
- **`sku`** es único por negocio (`unique (tenant_id, sku)`, por eso la variante lleva `tenant_id`) y se busca con índice `pg_trgm`.
- Un producto sin variantes reales tiene **una sola variante**, así el resto del sistema trabaja siempre con `variant_id`.
- **Pacas:** cada categoría actual se convierte en un producto genérico ("Blusas") con una variante. Los tres niveles de precio actuales pasan a la variante o a listas de precios.

### Compras, lotes e inventario

```
suppliers(id, tenant_id, name, phone)
purchases(id, tenant_id, location_id, supplier_id, number, code, purchased_on, status, notes, archived_at, …costos)
purchase_lines(id, purchase_id, variant_id, quantity, unit_cost, lot_id)
lots(id, tenant_id, variant_id, purchase_id, lot_code, expires_on, unit_cost)
stock_movements(id, tenant_id, location_id, variant_id, lot_id, quantity, unit_cost,
                kind, ref_type, ref_id, reason, created_by, occurred_at, idempotency_key)
stock_levels(tenant_id, location_id, variant_id, lot_id, on_hand)            -- caché derivada
stock_counts(id, tenant_id, location_id, status, started_by, closed_at) / stock_count_lines(…)
transfers(id, tenant_id, from_location_id, to_location_id, status, …) / transfer_lines(…)
```

- **`kind`**: `purchase`, `sale`, `sale_correction`, `damage`, `adjustment`, `count`, `transfer_out`, `transfer_in`, `return`.
- **`stock_movements` no se edita ni se borra.** Corregir una venta agrega movimientos que compensan los anteriores; así el historial cuenta lo que pasó.
- **`stock_levels`** se mantiene en la misma transacción que el movimiento. Una tarea nocturna compara caché y libro y avisa si difieren.
- **Existencias negativas:** **no** se ponen como `check` en la base, porque rechazaría ventas hechas sin conexión que ya ocurrieron en la tienda. Se valida **al vender en línea** (según la preferencia del negocio: bloquear o avisar), y lo que llega de la cola sin conexión se acepta siempre, dejando el saldo negativo marcado para revisión.
- **Una "paca" es una compra** con varias líneas, una por categoría (o por variante), y un `lot_id` por línea.
- **Costo de las compras: dos métodos.**
  - `allocated` (pacas, y lotes que se compran a un precio global): el costo unitario **no** se guarda fijo. Se calcula como `(costo de la compra + otros gastos) / piezas vendibles`, igual que hoy, así que un daño sigue subiendo el costo de toda la paca. Sin esto, la verificación de "mismos totales" fallaría.
  - `per_line` (tiendas con factura por producto): `lots.unit_cost` es el costo de su línea y no cambia.
  - En ambos casos, la venta guarda `unit_cost_snapshot` en el momento de vender.
- **Recepción y costos van por separado:** el rol bodega registra cantidades recibidas (`purchase_lines.quantity` y los movimientos) sin ver ni editar importes. Los importes los carga o confirma el dueño o el administrador.
- **Transferencias en dos tiempos:** `transfer_out` en el origen al despachar y `transfer_in` en el destino al recibir. Entre ambos, la mercancía figura **en camino** (una ubicación virtual por transferencia, o `transfers.status = in_transit`), para que no desaparezca de los totales.
- **Asignación de lote al vender:** FIFO por defecto. Por vencimiento más próximo (FEFO) si el producto tiene `expires_on`. Lote elegido a mano para negocios de pacas, que hoy eligen la paca.

### Ventas, pagos y caja

```
sales(id, tenant_id, location_id, number, customer_id, status, fulfillment, delivery_status,
      totals…, sold_at, created_by, idempotency_key)
sale_lines(id, sale_id, variant_id, quantity, unit_price, discount, tax, unit_cost_snapshot)
sale_line_lots(sale_line_id, lot_id, quantity)                       -- reemplaza sale_item_allocations
payments(id, tenant_id, sale_id, amount, method, paid_at, cash_session_id, created_by)
cash_sessions(id, tenant_id, location_id, opened_by, opened_at, opening_amount, closed_at, counted_amount, expected_amount)
```

- **Una sola tabla `payments`.** Reemplaza `first_payment_*`, `second_payment_*` y `sale_additional_payments`. Permite abonos parciales sucesivos, algo que hoy la base no admite.
- **`cash_sessions`** (turnos de caja por persona y sucursal) reemplaza el arqueo por rango de fechas. Cada pago en efectivo queda ligado al turno abierto.
- **`unit_cost_snapshot`** guarda el costo al vender, para que el margen histórico no cambie si después se corrige una compra.
- **Hora real y hora de recepción.** `sales.sold_at`, `payments.paid_at` y `stock_movements.occurred_at` son la hora real en que ocurrió; `received_at` es cuándo llegó al servidor. Los reportes y el arqueo usan la hora real. Hoy `register_sale_with_items` registra el primer pago con la hora actual: hay que corregirlo antes de vender sin conexión.
- **Pagos sin conexión con la caja ya cerrada:** van al turno de esa persona que estaba abierto a la hora real del pago. Si ese turno ya se cerró, el pago queda como **ajuste posterior** del turno y el cierre muestra la diferencia, en lugar de reabrirlo.
- **Saldo a favor:** `customer_credits(id, tenant_id, customer_id, amount, origin: return|overpayment, sale_id, used_in_payment_id)` para devoluciones y pagos de más. Se usa como un medio de pago más (`method = credit`).

### Transversales

```
document_sequences(tenant_id, doc_type, prefix, next_value)        -- PAC-0001, V-0001… por negocio
audit_log(id, tenant_id, user_id, action, entity, entity_id, before jsonb, after jsonb, at)  -- sustituye business_history
outbox(id, tenant_id, topic, payload, created_at, processed_at)     -- avisos push y correos desde el worker
api_idempotency_keys(… tenant_id …)                                 -- ya existe; pasa de owner_id a tenant_id + user_id
```

**Numeración por negocio:** hoy `bale_number` es global, así que un negocio nuevo empieza en `PAC-0347`. Los códigos existentes se conservan tal cual como texto, y la numeración nueva sigue desde el máximo actual de cada negocio.

## Aislamiento entre negocios

1. Cada tabla de negocio lleva `tenant_id not null` e índices que empiezan por `tenant_id`.
2. En cada transacción, Go fija el negocio activo con `set_config('app.tenant_id', …, true)`, junto al `sub` que ya fija hoy.
3. La política RLS de cada tabla es `tenant_id = app.current_tenant()`, donde `current_tenant()` devuelve el valor solo si `auth.uid()` tiene una membresía activa en ese negocio. Así, un token válido con un `app.tenant_id` ajeno no ve nada.
4. **El negocio activo viaja en la cabecera `X-Tenant-Id`.** Si falta y la persona tiene un solo negocio, se usa ese. `/v1/me` devuelve sus membresías. La cabecera debe agregarse a `Access-Control-Allow-Headers` (CORS) y a la **huella de idempotencia**, para que la misma clave en dos negocios no se confunda.
5. **Membresía:** sucursales permitidas (`allowed_location_ids`; vacío significa todas), PIN propio para cambiar de persona en un teléfono compartido y límite de descuento para cajeros.

## Migración de los datos actuales

**Truco clave:** a cada cuenta existente se le crea un negocio con **`tenant.id = owner_id`**. Así, rellenar `tenant_id` es copiar `owner_id`, sin buscar en tablas de equivalencias, y las pruebas actuales siguen siendo válidas.

| Hoy | Después |
|---|---|
| `profiles` (dueño) | `tenants` (mismo id) + `memberships(role=owner)` + `locations` "Principal" |
| `business_profiles`, `business_settings` | `tenants.settings` o se quedan con `tenant_id` |
| `categories` | `categories` + un `product` y una `product_variant` por categoría |
| `bales` | `purchases` (se conserva el `code`) |
| `bale_inventory` | `purchase_lines` + `lots` + movimientos `purchase` |
| `bale_other_expense_items` | costos adicionales de `purchases` |
| `sale_items` + `sale_item_allocations` | `sale_lines` + `sale_line_lots` + movimientos `sale` |
| `damaged_products` | movimientos `damage` con su motivo |
| `sales.first_/second_payment_*`, `sale_additional_payments` | `payments` |
| `cash_reconciliations` | se conservan como historial; los turnos nuevos van en `cash_sessions` |
| `business_history` | `audit_log` |
| `daily_summaries` | se recalculan desde el libro; dejan de depender de `pg_cron` |

**Verificación de la migración**, obligatoria antes de cada paso en producción, con un script que compare para cada negocio:
- existencias por paca y categoría: contadores viejos frente a la suma de movimientos;
- totales de ventas, cobros y saldos;
- los 16 indicadores del dashboard y las finanzas de cada compra, calculados por Go sobre el modelo viejo y sobre el nuevo.

Los casos de oro y las 300+ pruebas actuales son la red de seguridad: deben seguir pasando en cada paso.

## Pasos

| Paso | Qué cambia | Reversible |
|---|---|---|
| **C1. Negocio y personas** | `tenants`, `memberships`, `locations`; `tenant_id = owner_id` en todas las tablas; `X-Tenant-Id`; zona horaria y moneda guardadas por negocio | Sí: las columnas viejas siguen ahí |
| **C2. Empleados** | Invitar personas a un negocio, roles y permisos en Go; **RLS por negocio** en lugar de por dueño; navegación por rol | Sí |
| **C3. Catálogo y libro** | Productos, variantes, unidades, lotes y `stock_movements`, rellenados desde las pacas; Go escribe en el modelo nuevo | Con copia de seguridad y verificación |
| **C4. Pagos y caja** | `payments` y `cash_sessions` | Con verificación |
| **C5. Contraer** | Retirar columnas y tablas viejas | No: solo cuando C1 a C4 lleven semanas estables |

### Estado de C1

Hecho en la rama, **sin aplicar en ninguna base real**: `supabase/migrations/20261210010000_tenants_memberships_locations.sql`.

- Cada cuenta tiene su negocio con el mismo id, una membresía de dueña y la sucursal "Principal". Las cuentas nuevas los reciben con un trigger en `profiles`.
- 14 tablas ganan `tenant_id not null` (igual a `owner_id`), con clave foránea a `tenants` y un trigger que lo completa, porque las funciones SQL actuales solo escriben `owner_id`. El relleno se hace con los triggers de cada tabla apagados: si no, cambiaría `updated_at`, rechazaría las pacas archivadas y recalcularía resúmenes.
- El nombre del negocio se sigue editando en `business_profiles` y se copia a `tenants`.
- La API resuelve el negocio con `X-Tenant-Id` en la misma consulta que comprueba la cuenta activa, sin una ida extra a la base, y lo fija en `app.tenant_id`. `/v1/me` devuelve `memberships`.
- Una prueba (`backend/internal/migrationtest`) aplica C1 sobre una base con datos creados por las funciones de siempre, incluida una paca archivada, y comprueba que no cambia ninguna fila existente, que se puede repetir y que se sigue vendiendo.

**Dos cosas pasan a C2** porque en C1 no cambian nada y sí agregan riesgo:

1. **Las políticas RLS siguen por dueño.** Mientras cada negocio tenga una sola persona, filtrar por dueño o por negocio da lo mismo. Además, las funciones SQL actuales escriben `owner_id = auth.uid()`, así que un empleado escribiría en su propio negocio y no en el del dueño. RLS por negocio y empleados tienen que llegar juntos, y después de C3.
2. **La zona horaria y la moneda se guardan, pero no se aplican ni se pueden cambiar.** Las funciones SQL y los cálculos de Go asumen America/Managua; si solo Go cambiara de zona, ambos darían fechas distintas. Se aplican en C3, cuando Go reemplace esas funciones.

**Orden recomendado: C1 → C3 → C2 → C4.** La venta rápida con productos y código de barras (C3) sirve a todos los negocios desde el primer día; los empleados (C2) solo a los que los tienen. [producto.md](producto.md) organiza las entregas visibles (E1 a E6) sobre estos pasos.

**Importante:** a partir de **C3**, la app ya no puede funcionar con Supabase directo (`VITE_API_URL` vacía), porque las funciones SQL de hoy escriben en las tablas viejas. Mantener ambos caminos duplicaría el trabajo. Antes de C3, la app debe estar en producción usando la API en Go.

## Impacto en la API

- **Cabecera `X-Tenant-Id`** y membresías en `/v1/me`.
- **Rutas nuevas:** `/v1/products` (con búsqueda por SKU y código de barras), `/v1/locations`, `/v1/stock-movements`, `/v1/transfers`, `/v1/stock-counts`, `/v1/cash-sessions`, `/v1/members`.
- **Rutas actuales:** se mantienen sus formas mientras convivan los dos modelos. `purchases` sigue siendo el nombre público (ya lo es; "pacas" es solo vocabulario).
- **`/v1/sync?since=`** para el catálogo y las existencias sin conexión, sobre el libro de movimientos.

## Decisiones que necesito del usuario

Están todas en una sola lista, con su recomendación: [producto.md, sección de decisiones](producto.md). Incluye sucursales, existencias negativas, impuestos y comprobantes, listas de precios y la fecha para activar la API en producción, que es requisito de C3.
