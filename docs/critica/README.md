# Crítica de ControlShop: resumen y plan

Revisión del commit `130d50c` hecha por dos sesiones de Claude en paralelo:

- [frontend-movil.md](frontend-movil.md): experiencia en móvil, acoplamiento a "pacas" y dependencias de Supabase en el frontend.
- [backend-go-postgres.md](backend-go-postgres.md): base de datos, seguridad, propuesta Go + Postgres y modelo multi-negocio.

## Diagnóstico en una línea

La base es sólida (integridad en SQL, transacciones, pruebas sobre Postgres, vocabulario configurable), pero el sistema está diseñado para **un usuario con un negocio de pacas** y **descarga toda la base en cada acción**. Eso impide escalar a varios negocios y hace que el uso en móvil sea lento y frágil.

## Los 5 problemas de fondo

| # | Problema | Efecto en móvil o multi-negocio |
|---|---|---|
| 1 | Cada acción vuelve a descargar toda la base (14 consultas) | Lento y caro con datos móviles; el botón se queda en "Guardando…" |
| 2 | Cada usuario es a la vez el negocio (`owner_id`) | Sin empleados, roles ni sucursales |
| 3 | El inventario se lleva por paca y categoría | Sin productos, SKU, código de barras, variantes ni unidades |
| 4 | El stock son contadores sin libro de movimientos | Sin kardex, conteos ni sincronización offline segura |
| 5 | Sin modo offline ni idempotencia | Sin señal no se vende; reintentar duplica registros |

## Plan por fases

**Fase A: arreglos rápidos en el código actual (días, sin esperar a Go)**
1. No perder la venta a medio escribir al cambiar de app (C1).
2. "Registrar otro" bloqueado y cliente duplicado al reintentar (A1, A2).
3. Campos de 16 px, `inputMode` numérico y estilos de botón con capas de Tailwind (A3, A5, M4).
4. Avisos compactos y scroll al inicio al navegar (A4, A6).
5. Total y "Cobrar" fijos abajo; confirmar la venta sin esperar la recarga (C3, C4).
6. Botón "Reintentar" cuando falla el perfil (C2).

**Fase B: API en Go, primero de lectura**
- Monolito modular en Go (`pgx` + `sqlc`, goose, River). Lee la base actual y valida los JWT de Supabase.
- Pasar al servidor los cálculos de dashboard, pacas, caja y alertas. Después, endpoints paginados.
- En el frontend, `src/lib/api.js` con TanStack Query, pantalla por pantalla, y división del código por rutas.

**Fase C: modelo multi-negocio**
- `tenants`, `memberships` con roles, `locations`; productos, variantes, unidades decimales y lotes con vencimiento.
- `stock_movements` como fuente de verdad, una tabla única `payments` y cajas por turno.
- Zona horaria, moneda e impuestos por negocio. Numeración de documentos por negocio.
- Migración de datos: pacas a compras y lotes, `owner_id` a `tenant_id`, usuario a `username`.

**Fase D: venta rápida y offline**
- Botón "Vender" y navegación por rol; búsqueda, productos frecuentes, +/− y escaneo (BarcodeDetector con ZXing como alternativa).
- Cola offline con `Idempotency-Key` y `/v1/sync`. No antes de tener idempotencia.

**Fase E: salida de Supabase**
- Auth propia (argon2id, sesión revocable por dispositivo, bloqueo con PIN), worker de push y jobs en Go, y apagar PostgREST, `pg_cron`, `pg_net` y Vault.

## Orden de giros

Ropa y abarrotes primero; ferretería después; farmacia al final, por lotes y vencimiento obligatorios y por la normativa local.

## Pendiente de verificar

Teléfonos físicos, Safari de iOS, lectores de pantalla, red móvil real y el portal `admin/` en ejecución.
