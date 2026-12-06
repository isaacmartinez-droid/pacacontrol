# Crítica del backend y propuesta Go + Postgres

Revisión de `supabase/` (33 migraciones, ~7 600 líneas de SQL), `api/`, `server/` y la capa de datos del frontend (`src/context/PacaDataContext.jsx`).
Objetivo: un backend propio en **Go + PostgreSQL** que sirva a **varios tipos de negocio** y responda rápido en **móvil**.

## Lo que está bien y conviene conservar

- **La integridad vive en la base de datos.** Hay `check`, columnas generadas (`available_quantity`), `for update` al asignar inventario y triggers que validan que las relaciones sean del mismo dueño. Ese rigor hay que mantenerlo.
- **Las operaciones críticas son atómicas.** Ventas, alta de pacas y correcciones de pedidos se hacen en una sola transacción (RPC).
- **Hay pruebas contra Postgres real** con `pglite` (`tests/*.postgres.test.js`). Esa base de pruebas sirve para validar la migración.
- **Ya existe la base del multi-negocio.** `business_templates`, `business_profiles`, vocabulario configurable (`Paca`/`Compra`, `Pieza`/`Producto`) y onboarding.
- **El dispatcher de push es correcto.** Usa un candado con token, comparación de secretos con `timingSafeEqual` y valida los endpoints contra SSRF.

## Hallazgos por severidad

### Críticos (bloquean el multi-negocio o el uso en móvil)

1. **La app descarga TODA la base en cada refresco.** [PacaDataContext.jsx:196-211](../../src/context/PacaDataContext.jsx#L196-L211) lanza 14 consultas, pagina todo con `loadAllRows` de 500 en 500 y lo repite tras cada venta o gasto, cada 60 s y en cada `focus`/`visibilitychange`. Además, la consulta de `sales` trae todos los pedidos de la historia con items, asignaciones y pacas anidadas. En un celular con datos móviles esto se vuelve lento y caro a los pocos meses de uso. Es el problema número 1 para el objetivo móvil.
   → La API debe ofrecer endpoints paginados y agregados (dashboard, listas con cursor) y devolver solo lo que cambió, nunca el histórico completo.

2. **"Cuenta = usuario = negocio".** Todas las tablas usan `owner_id = auth.uid()` ([initial_schema.sql](../../supabase/migrations/20260906000000_initial_schema.sql)). No hay forma de tener **empleados**, **roles** (dueño, cajero, bodega) ni **varias sucursales o bodegas**. Para varios negocios hace falta separar *tenant* (negocio), *usuario* y *membresía con rol*.

3. **El modelo de inventario es de pacas, no de productos.** El inventario es `bale_inventory` (paca × categoría) con contadores `sold_quantity` y `damaged_quantity`, y la venta asigna por **categoría** con FIFO de pacas ([initial_schema.sql:244-266](../../supabase/migrations/20260906000000_initial_schema.sql#L244-L266)). No existen producto, SKU, código de barras, variantes (talla, color), unidades de medida (kg, litro, caja de 12), stock mínimo, precio por producto ni ubicación. Una ferretería, una farmacia o unos abarrotes no caben en este modelo.

4. **El stock son contadores mutables, sin libro de movimientos.** No hay una tabla `stock_movements` (entrada, venta, merma, ajuste, transferencia, devolución). Sin ese libro no hay auditoría de inventario, ni kardex, ni conteo físico, ni costo promedio o FIFO real por producto, ni sincronización offline segura.

### Altos

5. **La lógica de negocio está en ~74 funciones `SECURITY DEFINER` en PL/pgSQL**, repartidas en 29 migraciones. Hay varias redefiniciones de la misma función (`register_sale` ×6, `inventory_summary` ×4, `bale_summary` ×4), así que la versión vigente solo se descubre leyendo la última migración que la toca. Es difícil de probar, depurar y revisar. En Go, la lógica pasa a servicios con pruebas unitarias, y en SQL quedan solo las restricciones.

6. **Zona horaria fija en el código y parches por reemplazo de texto.** Primero era `America/Guatemala`. Para cambiar a Nicaragua, [20260917020000_nicaragua_business_timezone.sql](../../supabase/migrations/20260917020000_nicaragua_business_timezone.sql) hace `replace()` sobre `pg_get_functiondef` y re-ejecuta las funciones. Es frágil: cualquier función nueva que no esté en la lista queda con la zona vieja, y un negocio en otro país no tiene cómo configurarlo. → `timezone`, `currency` y `locale` deben ser columnas del negocio.

7. **Los resúmenes diarios recorren a todos los usuarios en un solo cron.** `refresh_daily_summaries` hace `for v_owner_id in select id from public.profiles loop` ([daily_summaries.sql](../../supabase/migrations/20260908000000_daily_summaries.sql)) dentro de `pg_cron`. Escala O(n) dentro de una sola transacción y depende de `pg_cron`, `pg_net` y Vault de Supabase. → Usar un worker en Go con una cola de jobs por negocio, o vistas materializadas, o cálculo bajo demanda con índices.

8. **Los pagos están desnormalizados.** `sales` tiene `first_payment_*` y `second_payment_*`, además de la tabla `sale_additional_payments` ([customer_finances.sql](../../supabase/migrations/20260908040000_customer_finances.sql), [supplemental_order_payments.sql](../../supabase/migrations/20260915020000_supplemental_order_payments.sql)). Debe existir una sola tabla `payments` (venta, monto, método, fecha, usuario y caja).

9. **Dependencia fuerte de servicios propios de Supabase.** `auth.users`, triggers sobre `auth.users`, `auth.uid()` en todo el SQL, Edge Function (`activate-account`), Vault, `pg_net`, PostgREST (`notify pgrst`) y la `service_role` usada desde Vercel (`server/push.js`). Cada uno necesita un reemplazo explícito en el plan de migración (ver más abajo).

### Medios

10. **Numeración global entre clientes.** `bale_number bigint generated by default as identity unique` y `code 'PAC-0001'` son únicos en **toda la base**. Un negocio nuevo ve su primera paca como `PAC-0347` y eso filtra cuántos registros hay en total. → Usar secuencias por negocio (`document_sequences(tenant_id, type, next)`).
11. **Escrituras directas a tablas desde el navegador** (`expenses.insert`, `customers.insert`, `monthly_expense_commitments.update`, `categories.insert`). Hoy las protegen RLS y triggers. En la API en Go todo debe pasar por endpoints con validación y sin acceso directo a tablas.
12. **Sin idempotencia.** Si el móvil reintenta una venta por mala señal, se registra dos veces. → Encabezado `Idempotency-Key` en cada escritura.
13. **Precios de solo tres niveles** (`economic`, `standard`, `premium`) por categoría. Faltan listas de precios, precio por producto o variante, mayoreo por cantidad, impuestos (IVA) y descuentos.
14. **Solo hay "categorías".** No existen marcas, proveedores (la compra de una paca no tiene proveedor), órdenes de compra ni cuentas por pagar.
15. **Mezcla de convenciones de fechas** (`timezone('utc', now())` frente a `now()`). Además, `default current_date` depende de la zona del servidor, lo que motivó una migración de corrección.

### Bajos

16. Hay `setup/reset_all_data.sql` en el repo, que borra todo. Conviene protegerlo o sacarlo del flujo normal.
17. `install_staging.sql` tiene 4 500+ líneas generadas a mano. Con una herramienta de migraciones (goose, atlas) no hace falta.
18. El push recarga todos los datos del dueño (`loadOwnerAlertsData`) por cada ronda. Con eventos (outbox) solo se notificaría lo que cambió.

## Arquitectura propuesta

```
[PWA React (móvil primero)] --HTTPS/JSON--> [API Go]  --pgx--> [PostgreSQL 16/17]
        |  cola offline + Idempotency-Key       |  worker Go (jobs) ---^
        |                                       +--> Web Push (VAPID), correo, almacenamiento de archivos
```

**Stack Go recomendado**
- HTTP: `net/http` con el router de Go 1.22+ o `chi`. Contrato **OpenAPI**, con tipos TypeScript generados para el frontend.
- Datos: `pgx/v5` + **`sqlc`**: SQL escrito a mano y verificado en compilación, sin ORM mágico.
- Migraciones: **goose** o **atlas**, versionadas y ejecutadas en CI.
- Jobs: **River** (cola sobre Postgres, sin Redis) para resúmenes diarios, push, correos y limpieza.
- Auth: JWT de acceso corto (15 min) más refresh token rotativo en una cookie `HttpOnly` y contraseñas con `argon2id`. Alternativa de transición: validar los JWT de Supabase Auth mientras se migran los usuarios.
- Observabilidad: `slog` con JSON, OpenTelemetry y `/healthz`. Errores con códigos estables para traducirlos en la UI.
- Despliegue: un binario más Postgres gestionado (Neon, RDS, Cloud SQL, o el Postgres de Supabase usado solo como base de datos). Fly.io, Railway, Render o un VPS con Docker.

**Estructura (monolito modular)**
```
cmd/api, cmd/worker
internal/
  auth/        usuarios, sesiones, invitaciones
  tenancy/     negocios, sucursales, membresías, roles
  catalog/     productos, variantes, categorías, unidades, códigos de barras, precios
  inventory/   ubicaciones, movimientos, existencias, conteos, transferencias
  purchasing/  proveedores, compras/lotes (generaliza "pacas"), costos
  sales/       ventas, items, pagos, entregas, devoluciones
  cash/        cajas, turnos, arqueos
  customers/   clientes, saldos (cuentas por cobrar)
  reports/     dashboard y resúmenes
  notify/      outbox, web push
db/migrations, db/queries (sqlc)
```

## Modelo de datos multi-negocio (núcleo)

```
tenants(id, name, country, currency, timezone, locale, template_key, settings jsonb)
users(id, username unique, email null, password_hash, name)   -- las cuentas actuales entran con "usuario" (hoy usuario@<host Supabase>)
memberships(tenant_id, user_id, role: owner|admin|cashier|warehouse, status)
locations(id, tenant_id, name, type: store|warehouse)            -- sucursales y bodegas
categories(id, tenant_id, parent_id, name)
products(id, tenant_id, category_id, name, brand, unit, track_stock, tax_rate, is_active)
product_variants(id, product_id, sku, barcode, attributes jsonb, price, cost, min_stock)
units(code, name, allows_decimals)                                -- unidad, kg, metro, litro, caja; cantidades numeric(14,3)
lots(id, tenant_id, variant_id, purchase_id, lot_code, expires_at) -- asignación FIFO, o por vencimiento más próximo (farmacia, perecederos)
suppliers(id, tenant_id, name, phone)
purchases(id, tenant_id, location_id, supplier_id, number, date, extra_costs jsonb)   -- una "paca" = una compra/lote
purchase_lines(id, purchase_id, variant_id, qty, unit_cost)
stock_movements(id, tenant_id, location_id, variant_id, qty(+/-), unit_cost,
                kind: purchase|sale|damage|adjust|transfer_in|transfer_out|return,
                ref_type, ref_id, lot_id, created_by, created_at)               -- libro inmutable
stock_levels(location_id, variant_id, on_hand, reserved)                         -- caché derivada del libro
sales(id, tenant_id, location_id, number, customer_id, status, fulfillment, totals, created_by)
sale_lines(id, sale_id, variant_id, qty, unit_price, discount, tax, unit_cost_snapshot)
payments(id, tenant_id, sale_id, amount, method, paid_at, cash_session_id)
cash_sessions(id, location_id, opened_by, opened_at, closed_at, expected, counted)
expenses(id, tenant_id, location_id, category, amount, date, purchase_id?)
document_sequences(tenant_id, doc_type, next_value)
audit_log(id, tenant_id, user_id, action, entity, entity_id, diff jsonb, at)
outbox(id, tenant_id, topic, payload, processed_at)
```

- **Aislamiento entre negocios**: `tenant_id` en todas las tablas e índices `(tenant_id, …)`. Como defensa en profundidad se **mantiene RLS** con `SET LOCAL app.tenant_id = …` por transacción desde Go, así que un bug en un handler no puede filtrar datos de otro negocio.
- **Pacas sin perder compatibilidad**: una paca pasa a ser una `purchase` con líneas por categoría o variante genérica. El FIFO por lote se conserva con `lot_id` en `stock_movements`. La plantilla `legacy_bales` sigue mostrando el vocabulario "Paca" y "Pieza".

## API pensada para móvil

- `GET /v1/dashboard?date=` devuelve los KPIs ya agregados en una respuesta pequeña.
- Listas con **paginación por cursor** (`?cursor=&limit=30`) y búsqueda en el servidor (`pg_trgm` para nombre, SKU y código de barras).
- `GET /v1/sync?since=<version>` devuelve los cambios incrementales para el modo offline (catálogo y existencias).
- Todas las escrituras aceptan `Idempotency-Key`. La venta se registra en un solo `POST /v1/sales` transaccional, que **acepta un cliente nuevo en la misma transacción** (hoy, reintentar una venta fallida duplica al cliente).
- **Antes de paginar**, mover al servidor los cálculos que hoy usan todo el historial en el navegador (`dashboardFinancials`, `baleFinancials`, `cashReconciliation`, `alerts`). Si no, los totales saldrán mal sin avisar. Sus pruebas actuales sirven como casos de referencia.
- Respuestas comprimidas (gzip/br), `ETag` en el catálogo y payloads chicos.

## Plan de migración (sin apagar el sistema)

1. **Fase 0, preparación**: esquema nuevo en goose, importar el estado actual de las 33 migraciones como baseline y reutilizar las pruebas postgres existentes como pruebas de regresión.
2. **Fase 1, API de lectura**: Go lee la misma base (Supabase Postgres como Postgres puro) y valida los JWT de Supabase. El frontend cambia `PacaDataContext` por un cliente de API, pantalla por pantalla, empezando por el dashboard paginado, que es la mejora inmediata en móvil.
3. **Fase 2, escrituras**: las RPC se mueven a servicios Go (venta, compra, merma, pagos), con pruebas que comparan resultados contra las RPC actuales.
4. **Fase 3, modelo nuevo**: migrar datos de `bales`/`bale_inventory` a `purchases`/`stock_movements`, de `owner_id` a `tenant_id` y de los pagos 1 y 2 más los adicionales a `payments`.
5. **Fase 4, auth propia y salida de Supabase**: migrar los usuarios (Supabase exporta hashes bcrypt compatibles), los crons a River, el push al worker y la Edge Function a un endpoint. Después se apaga PostgREST.

## Prioridades del backend

1. Endpoints paginados y agregados en lugar de la descarga total (impacto directo en móvil).
2. `tenant_id` + `memberships` con roles + `locations`.
3. Catálogo de productos y variantes con SKU, código de barras y unidades.
4. Libro `stock_movements` como fuente de verdad del inventario.
5. Tabla única `payments` y cajas por turno.
6. Zona horaria, moneda e impuestos por negocio.
7. Idempotencia y cola offline para registrar ventas con mala señal.
8. Lógica de negocio en Go con `sqlc` y pruebas, dejando en SQL solo las restricciones.
9. Worker de jobs (River) en lugar de `pg_cron`/`pg_net`/Vault.
10. Auditoría (`audit_log`) y numeración de documentos por negocio.
