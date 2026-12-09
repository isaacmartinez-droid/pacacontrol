# ControlShop: ficha del proyecto

## Problema y para quién
Las personas que revenden mercadería comprada por lote (por ejemplo, pacas de ropa) y otros negocios pequeños de Nicaragua no saben cuánto ganan con cada lote, quién les debe ni cuánto inventario les queda. ControlShop lleva compras, ventas, cobros, gastos e inventario desde el teléfono, en córdobas (C$), y calcula la ganancia y lo que falta por recuperar de cada lote.

## Funciones reales (con respaldo en código)
Rutas definidas en `src/App.jsx`; páginas en `src/pages/`.
| Función | Ruta | Archivo |
|---|---|---|
| Panel de inicio: ventas del día, semana y mes, cobros, deudas, lote en venta y gráfica semanal | `/` | `src/pages/DashboardPage.jsx` |
| Registrar venta por lote o por producto con varios artículos, precio sugerido, pagos parciales y método de pago | `/ventas/nueva` | `src/pages/NewSalePage.jsx` |
| Pedidos: lista, edición y estado de entrega | `/ventas`, `/ventas/:saleId/editar` | `src/pages/SalesPage.jsx`, `src/pages/EditSalePage.jsx` |
| Clientes, historial de compras y saldos | `/clientes`, `/clientes/:customerId` | `src/pages/CustomersPage.jsx`, `src/pages/CustomerDetailPage.jsx` |
| Compras por lote (pacas) con costos de transporte y otros gastos | `/pacas`, `/pacas/nueva` | `src/pages/BalesPage.jsx`, `src/pages/NewBalePage.jsx` |
| Productos por unidad con variantes (máx. 2 características), compra y venta por producto con costo de lo más antiguo primero | `/productos` | `src/pages/ProductsPage.jsx` |
| Inventario por categoría y lote, con costo y precio sugerido | `/inventario` | `src/pages/InventoryPage.jsx` |
| Productos dañados | `/productos-danados` | `src/pages/DamagedProductsPage.jsx` |
| Gastos del negocio y gastos fijos mensuales | `/gastos` | `src/pages/ExpensesPage.jsx` |
| Arqueo de caja | `/caja` | `src/pages/CashReconciliationPage.jsx` |
| Reportes: cierre diario y resultado de cada lote | `/reportes` | `src/pages/ReportsPage.jsx` |
| Alertas y avisos | `/alertas` | `src/pages/AlertsPage.jsx`, `src/components/common/AlertBanners.jsx` |
| Historial de cambios | `/historial` | `src/pages/HistoryPage.jsx` |
| Configuración guiada del negocio por plantillas | `/configurar-negocio` | `src/pages/BusinessOnboardingPage.jsx` |
| Activación de cuenta por invitación y restablecer contraseña | `/bienvenida/:token`, `/restablecer/:token` | `src/pages/ActivateAccountPage.jsx`, `src/pages/ResetPasswordPage.jsx` |
| Notificaciones push | — | `server/push.js` (prueba `server/push.test.js`), dependencia `web-push` |
| Portal administrativo separado (cuentas, modo soporte, seguimiento) | app aparte | `admin/` (`vite.admin.config.js`) |
| API en Go (en desarrollo) | — | `backend/` (`backend/openapi`, `backend/internal`) |

## Stack real
- Frontend (`package.json`): React 19.2, React Router 7.18, Vite 8.2, Tailwind CSS 4.3, lucide-react, @supabase/supabase-js 2.115, web-push 3.6.7.
- Pruebas (`package.json`): `node --test`, Playwright 1.63 (pruebas de pantalla), PGlite 0.5 (pruebas de base de datos Postgres en memoria).
- Backend y datos: Supabase (Postgres, autenticación, migraciones SQL en `supabase/migrations/`).
- API en Go (`backend/go.mod`): Go 1.27, pgx v5, golang-jwt v5, keyfunc v3, shopspring/decimal, embedded-postgres (pruebas); incluye `Dockerfile` y especificación OpenAPI.
- Hospedaje: Vercel (comprobado por las URLs públicas; `tests/vercel-config.test.js`).

## Estado (comprobado el 2026-12-06)
- App comercial: https://controlshop.vercel.app — en producción; respondió HTTP 200.
- Portal admin: https://controlshop-admin.vercel.app — en producción; respondió HTTP 200.
- API en Go: en desarrollo, sin publicar (la app funciona sin ella).
- Base preparada para varios negocios, personas y sucursales por cuenta (tablas `tenants`, `memberships`, `locations`); aún sin pantallas.

## Datos medibles
- Pantallas de la app comercial: 31 archivos en `src/pages/` (29 rutas con nombre en `src/App.jsx`, más la de inicio y la de página no encontrada).
- Páginas del portal admin: 9 archivos en `admin/src/pages/`.
- Migraciones de base de datos: 48 (`supabase/migrations/`).
- Pruebas: 205 pruebas automáticas en `npm test` (todas pasan), 2 pruebas de pantalla con Playwright (`tests/business-ui.smoke.mjs`, `tests/admin-ui.smoke.mjs`) y 1 de contrato de la API (`tests/api-contract.integration.mjs`); en Go, 24 archivos `_test.go` con 77 funciones `Test`.
- Primer commit: 2026-09-06.
- Commits: 140 en `main` (comprobado el 2026-12-06).
- Uso en producción (consulta de solo lectura con conteos agregados, 2026-12-06): 3 perfiles activos (de 3 en total; este número puede incluir cuentas de administración o de prueba, porque la consulta no las separó) y 1 negocio con la configuración terminada.
- Ingresos, retención, clientes pagando: no verificable.

## Capturas (datos ficticios, servidor local con Supabase simulado)
- `escritorio-01-inicio.png` (1440×900): panel de inicio.
- `escritorio-02-nueva-venta.png` (1440×900): registrar una venta.
- `escritorio-03-inventario.png` (1440×900): inventario por categoría y lote.
- `telefono-01-inicio.png` (390×844): inicio en el teléfono.
Se hicieron con el mismo método que `tests/business-ui.smoke.mjs`: Vite en local y todas las peticiones a Supabase respondidas con datos inventados (negocio ficticio "Variedades Luna", compras C-0012 a C-0014, clientes con nombres inventados). No se usó producción ni staging.

## Qué se puede mostrar en público
Sí:
- Las capturas de esta carpeta (todo lo que se ve es inventado).
- Las URLs públicas de la app y del portal (el portal pide inicio de sesión).
- El stack, las funciones y los números de esta ficha.

No:
- Datos de clientes, ventas o montos reales, ni capturas tomadas de producción.
- Nombres de negocios o de personas que usan el sistema.
- Las referencias de proyecto de Supabase, las URLs internas de base de datos o de staging, y los paneles de Vercel o Supabase.
- Llaves, tokens, contraseñas o el contenido de los archivos `.env`.
- Los códigos de invitación o activación.
